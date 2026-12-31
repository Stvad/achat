import {expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {botIn, createBridgeBots} from './bridgeBots'
import {fakeEngine} from './engine.testing'
import type {StateEvent} from './unstarted'

const [SERVER, BOT] = ['bridge.example.org', '@bot:bridge.example.org']
const says = (sender = BOT, type = 'dm', id = '7') =>
  ({type: 'm.bridge', state_key: id, sender, content: {protocol: {id: 'facebook'}, channel: {id}, 'com.beeper.room_type': type}}) as unknown as StateEvent

const setUp = (state: Record<string, StateEvent[]> = {'!a:x': [says()], '!b:x': [says()], '!g:x': [says(BOT, 'default')]}) => {
  const there = {servers: [SERVER] as string[] | null, key: 'k1' as string | null, sealed: {state: 'plain', content: null as unknown, can_seal: true}, left: new Set<string>(), changes: 0}
  const {engine} = fakeEngine({
    account: {
      sealedData: async () => there.sealed,
      setSealedData: async ({content}: {content: unknown}) => {
        there.sealed = {state: 'sealed', content, can_seal: true}
        return null
      },
    },
    session: {syncStatus: async () => ({state: 'live'})},
    room_state: {eventsRaw: async ({room_id: id}: {room_id: string}) => state[id] ?? []},
  })
  const rooms = () => Object.keys(state).map(id => ({room_id: id, state: there.left.has(id) ? 'left' : 'joined', bridge: {network: 'Messenger'}, latest_event: null}))
  const core = {engine, userId: '@me:x', rooms, changed: async () => void there.changes++, onDispose: () => {}} as unknown as ChatCore
  const bots = createBridgeBots(core, () => there.servers, async () => there.key)
  const known = async () => {
    await vi.waitFor(() => expect(bots.list()).not.toHaveLength(0))
    return vi.waitFor(() => {
      const list = bots.list()
      expect(list).not.toBeNull()
      return list!
    })
  }
  return {bots, there, known}
}

it('suggests the bot that says where chats are from, and leaves no key before somebody has confirmed it', async () => {
  const {bots, known} = setUp()
  expect(await known()).toEqual([{id: BOT, server: SERVER, chats: 3, state: 'new'}])
  expect([...bots.keys()!]).toEqual([])
  await bots.confirm(BOT)
  expect((await known())[0].state).toBe('confirmed')
  expect(Object.fromEntries(bots.keys()!)).toEqual({
    '!a:x': {bot: BOT, key: 'k1', isOfTwo: true}, '!b:x': {bot: BOT, key: 'k1', isOfTwo: true}, '!g:x': {bot: BOT, key: 'k1', isOfTwo: false},
  })
  expect(bots.keys(), 'the same until something changes').toBe(bots.keys())
})

it('keeps to the identity that was confirmed when the bot has another one, until somebody confirms that', async () => {
  const {bots, there, known} = setUp()
  await known()
  await bots.confirm(BOT)
  there.key = 'k2'
  await vi.waitFor(() => expect(bots.list()?.[0].state).toBe('changed'))
  expect(bots.keys()!.get('!a:x')?.key).toBe('k1')
  await bots.confirm(BOT)
  await vi.waitFor(() => expect(bots.list()?.[0].state).toBe('confirmed'))
  expect(bots.keys()!.get('!a:x')?.key).toBe('k2')
  await bots.forget(BOT)
  expect(bots.keys()!.size).toBe(0)
})

it('leaves nothing once the server is off the list, nor of a room that was left', async () => {
  const {bots, there, known} = setUp()
  await known()
  await bots.confirm(BOT)
  there.left.add('!a:x')
  expect([...bots.keys()!.keys()]).toEqual(['!b:x', '!g:x'])
  there.servers = []
  expect(bots.keys()!.size).toBe(0)
  there.servers = null
  expect([bots.keys(), bots.list()], 'not known').toEqual([null, null])
})

it('says that it isn’t known while the entry can’t be read, instead of that nobody was confirmed', async () => {
  const {bots, there} = setUp()
  there.sealed = {state: 'locked', content: null, can_seal: false}
  await vi.waitFor(() => expect(bots.list()).toBeNull())
  expect(bots.keys()).toBeNull()
  await expect(bots.confirm(BOT)).rejects.toThrow('recovery key')
})

it('takes an entry that isn’t encrypted for none: the server may have made it up', async () => {
  const {bots, there, known} = setUp()
  there.sealed = {state: 'plain', content: {id: 'x', revision: 9, bots: [{id: BOT, key: 'k1'}]}, can_seal: true}
  expect((await known())[0].state).toBe('new')
  expect(bots.keys()!.size).toBe(0)
})

it('confirms none whose key this device doesn’t have, nor one of another server', async () => {
  const {bots, there, known} = setUp()
  await known()
  there.key = null
  await expect(bots.confirm(BOT)).rejects.toThrow('doesn’t know the bot’s key yet')
  there.key = 'k1'
  await expect(bots.confirm('@bot:other.example.org')).rejects.toThrow('server that you’ve added')
})

it('goes by one bot only: a room of which two say it, or somebody on another server, has none', async () => {
  expect(botIn([says()])).toEqual({bot: BOT, isOfTwo: true})
  expect(botIn([says(), says('@bot2:bridge.example.org', 'dm', '8')])).toBeNull()
  expect(botIn([])).toBeNull()
  const {bots} = setUp({'!a:x': [says('@bot:evil.example.org')]})
  await vi.waitFor(() => expect(bots.keys()).not.toBeNull())
  expect(bots.list()).toEqual([])
})
