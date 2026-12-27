import {afterEach, describe, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {createJoining} from './joining'

const BEA = '@b:x'
const membership = (of: string, is: unknown) => ({type: 'm.room.member', state_key: of, content: {membership: is}})

const write = async ({server, memory}: {server: () => Promise<unknown[]>; memory: string}) => {
  const invite = vi.fn(async () => null)
  const rpc = {
    rooms: {createDm: async () => '!r:x', invite},
    members: {member: async () => ({membership: memory})},
    room_state: {fullState: server},
  }
  expect(await createJoining({engine: {rpc}, userId: '@me:x', rooms: () => []} as unknown as ChatCore).direct(BEA)).toBe('!r:x')
  return invite
}

it('asks back someone who left without this device knowing yet', async () => {
  const invite = await write({memory: 'join', server: async () => [membership('@me:x', 'join'), membership(BEA, 'leave')]})
  expect(invite).toHaveBeenCalledExactlyOnceWith({room_id: '!r:x', user_id: BEA})
})

it('leaves someone alone who came back without this device knowing yet', async () => {
  expect(await write({memory: 'leave', server: async () => [membership('@me:x', 'leave'), membership(BEA, 'join')]})).not.toHaveBeenCalled()
})

it('goes by what it remembers when the server doesn’t say', async () => {
  const offline = async () => { throw new Error('offline') }
  expect(await write({memory: 'leave', server: offline})).toHaveBeenCalledOnce()
  expect(await write({memory: 'join', server: offline})).not.toHaveBeenCalled()
})

it('invites someone who was never in the chat that’s found', async () => {
  expect(await write({memory: 'unknown', server: async () => [membership('@me:x', 'join')]})).toHaveBeenCalledOnce()
})

it('says so when someone who left can’t be asked back, because nobody would read what’s written', async () => {
  const rpc = {
    rooms: {createDm: async () => '!r:x', invite: async () => { throw new Error('their server doesn’t answer') }},
    room_state: {fullState: async () => [membership(BEA, 'leave')]},
  }
  await expect(createJoining({engine: {rpc}, userId: '@me:x', rooms: () => []} as unknown as ChatCore).direct(BEA)).rejects.toThrow('doesn’t answer')
})

it('makes no second group after one of them couldn’t be invited, and invites who was left out', async () => {
  const known = [{room_id: '!old:x', name: 'Holiday', state: 'joined'}]
  const create = vi.fn(async () => {
    known.push({room_id: '!new:x', name: 'Holiday', state: 'joined'})
    throw new Error('their server doesn’t answer')
  })
  const invite = vi.fn(async () => null)
  const stateOf = (id: string) => [{type: 'm.room.create', state_key: '', sender: '@me:x', origin_server_ts: id === '!old:x' ? 1 : Date.now()}, {type: 'm.room.encryption', state_key: ''}, membership('@me:x', 'join'), membership(BEA, 'invite')]
  const {group} = createJoining({engine: {rpc: {rooms: {create, invite}, room_state: {fullState: async ({room_id: id}: {room_id: string}) => stateOf(id)}}}, userId: '@me:x', rooms: () => known} as unknown as ChatCore)
  const holiday = {name: 'Holiday', people: [BEA, '@c:x'], encrypted: true}
  await expect(group(holiday)).rejects.toThrow('doesn’t answer')
  expect(await group(holiday)).toBe('!new:x')
  expect(invite).toHaveBeenCalledExactlyOnceWith({room_id: '!new:x', user_id: '@c:x'})
  expect(create).toHaveBeenCalledOnce()
  await expect(group(holiday), 'after that it’s another group').rejects.toThrow()
  expect(create).toHaveBeenCalledTimes(2)
})

describe('after making a group failed', () => {
  const HOUR = 3_600_000
  const setUp = (known: object[]) => {
    vi.useFakeTimers({toFake: ['Date'], now: 100 * HOUR})
    const made = new Map<string, number>()
    const add = (id: string, at = Date.now()) => {
      made.set(id, at)
      known.push({room_id: id, name: 'Holiday', state: 'joined'})
    }
    const create = vi.fn(async () => { throw new Error('no connection') })
    const invite = vi.fn(async () => null)
    const fullState = async ({room_id}: {room_id: string}) => [{type: 'm.room.create', state_key: '', sender: '@me:x', origin_server_ts: made.get(room_id)}, membership('@me:x', 'join')]
    const {group} = createJoining({engine: {rpc: {rooms: {create, invite}, room_state: {fullState}}}, userId: '@me:x', rooms: () => known} as unknown as ChatCore)
    return {add, invite, press: () => group({name: 'Holiday', people: [BEA], encrypted: false})}
  }
  afterEach(() => void vi.useRealTimers())

  it('doesn’t take an old group for that one, which the list of rooms didn’t have yet', async () => {
    const {add, invite, press} = setUp([])
    await expect(press()).rejects.toThrow()
    add('!old:x', HOUR)
    await expect(press()).rejects.toThrow()
    expect(invite).not.toHaveBeenCalled()
  })

  it('doesn’t take one for it that was made in another app later, however often it’s tried again', async () => {
    const {add, invite, press} = setUp([])
    await expect(press()).rejects.toThrow()
    vi.setSystemTime(110 * HOUR)
    add('!elsewhere:x')
    vi.setSystemTime(120 * HOUR)
    await expect(press()).rejects.toThrow()
    await expect(press()).rejects.toThrow()
    expect(invite).not.toHaveBeenCalled()
  })

  it('goes on with it although the clocks of the server and the device differ a little', async () => {
    const {add, press} = setUp([])
    await expect(press()).rejects.toThrow()
    add('!new:x', Date.now() - 30_000)
    expect(await press()).toBe('!new:x')
  })
})

it('makes another group when somebody was left out after the first try, because they’re in that one already', async () => {
  const known: object[] = []
  const create = vi.fn(async () => {
    known.push({room_id: `!${create.mock.calls.length}:x`, name: 'Holiday', state: 'joined'})
    if (create.mock.calls.length === 1) throw new Error('their server doesn’t answer')
    return '!2:x'
  })
  const state = [{type: 'm.room.create', state_key: '', sender: '@me:x', origin_server_ts: Date.now()}, membership('@me:x', 'join'), membership(BEA, 'invite')]
  const {group} = createJoining({engine: {rpc: {rooms: {create, invite: async () => null}, room_state: {fullState: async () => state}}}, userId: '@me:x', rooms: () => known} as unknown as ChatCore)
  await expect(group({name: 'Holiday', people: [BEA, '@c:x'], encrypted: false})).rejects.toThrow('doesn’t answer')
  expect(await group({name: 'Holiday', people: ['@c:x'], encrypted: false})).toBe('!2:x')
})
