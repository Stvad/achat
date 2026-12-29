import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {EngineError} from '@/engine/engine'
import {fakeEngine, refusal} from './engine.testing'
import {createInvitations} from './invitations'

const MINUTE = 60_000
const [OWN, OTHER] = ['@bot:bridge.example.org', '@bea:example.org']
const tooOften = (ms: number) => new EngineError('join', JSON.stringify({code: 'rate_limited', retry_after_ms: ms}))
const offline = () => new EngineError('join', JSON.stringify({code: 'unavailable', report: {frames: [], http: {status: null, errcode: null}}}))

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** `invited` says who sent each invitation. */
const start = (invited: Record<string, string | null>, {servers = ['bridge.example.org'], left = [] as string[], spaces = [] as string[]} = {}) => {
  const world = {invited: {...invited}, isLive: true, refuse: (() => null) as (roomId: string) => Error | null, content: {servers, left}}
  const listeners = new Set<() => void>()
  const tell = () => listeners.forEach(listener => listener())
  const {engine, emit} = fakeEngine({account: {
    data: async () => world.content, setData: async ({content}: {content: never}) => { world.content = content; return null },
  }, room_state: {eventsRaw: async ({room_id}: {room_id: string}) => [{sender: world.invited[room_id], content: {membership: 'invite'}}]}})
  const rooms = () => Object.keys(world.invited).map(room_id => ({room_id, state: 'invited', room_kind: spaces.includes(room_id) ? 'space' : 'text'}))
  let [now, most] = [0, 0]
  const join = vi.fn(async ({address}: {address: string}) => {
    most = Math.max(most, ++now)
    await new Promise(resolve => { setTimeout(resolve, 10) })
    now--
    const error = world.refuse(address)
    if (error) throw error
    delete world.invited[address]
    tell()
    return address
  })
  const core = {engine, userId: '@me:x', rooms, listed: Promise.resolve(), changed: async () => tell(), onDispose: () => {}} as unknown as ChatCore
  const invitations = createInvitations(core, {isLive: () => world.isLive, join, subscribe: listener => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }})
  const stop = invitations.acceptWhere(({server}) => !!invitations.servers()?.includes(server))
  const joined = () => join.mock.calls.map(([{address}]) => address)
  return {world, tell, emit, join, joined, stop, invitations, most: () => most}
}
const soon = () => vi.advanceTimersByTimeAsync(5000)

it('accepts those that wait and those that come, from exactly that server', async () => {
  const {world, tell, joined} = start({'!a:x': OWN, '!b:x': OTHER, '!c:x': '@bot:bridge.example.org.evil.example', '!d:x': '@bot:not-bridge.example.org', '!e:x': '@bridge.example.org:example.org', '!f:x': '@bot:bridge.example.org:8448'})
  await soon()
  expect(joined()).toEqual(['!a:x'])
  world.invited['!new:x'] = '@ghost_1:bridge.example.org'
  tell()
  await soon()
  expect(joined()).toEqual(['!a:x', '!new:x'])
})

it('accepts what waits once a server is added, and nothing more once it’s removed', async () => {
  const {world, tell, joined, invitations} = start({'!a:x': OWN}, {servers: []})
  await soon()
  expect(joined()).toEqual([])
  await invitations.addServer('bridge.example.org')
  await soon()
  expect(joined()).toEqual(['!a:x'])
  await invitations.removeServer('bridge.example.org')
  world.invited['!b:x'] = OWN
  tell()
  await soon()
  expect(joined()).toEqual(['!a:x'])
})

it('accepts many one after the other, each once, and those to spaces', async () => {
  const ids = Array.from({length: 25}, (_, i) => `!${i}:x`)
  const {joined, most} = start(Object.fromEntries(ids.map(id => [id, OWN])), {spaces: ['!3:x']})
  await soon()
  expect(joined()).toEqual(ids)
  expect(most()).toBe(1)
})

it('asks about a room that the person left or declined, whoever invites them again', async () => {
  const {world, tell, joined, invitations} = start({'!left:x': OWN, '!a:x': OWN}, {left: ['!left:x']})
  await soon()
  expect(joined()).toEqual(['!a:x'])
  invitations.noteLeft('!a:x')
  world.invited['!a:x'] = OWN
  tell()
  await soon()
  expect(joined()).toEqual(['!a:x'])
})

it('asks for one only once, also if the list says a moment later that they’re in', async () => {
  const {world, tell, joined, join} = start({'!a:x': OWN})
  join.mockImplementation(async ({address}) => address)
  await soon()
  tell()
  await soon()
  expect([joined(), Object.keys(world.invited)]).toEqual([['!a:x'], ['!a:x']])
})

describe('when one can’t be accepted', () => {
  it('goes on with the others, and tries again ever later, but not for ever', async () => {
    const {world, joined} = start({'!bad:x': OWN, '!a:x': OWN})
    world.refuse = id => (id === '!bad:x' ? refusal(403) : null)
    await soon()
    expect(joined()).toEqual(['!bad:x', '!a:x'])
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(joined()).toHaveLength(3)
    await vi.advanceTimersByTimeAsync(24 * 60 * MINUTE)
    expect(joined()).toHaveLength(6)
  })

  it('leaves the server alone for as long as it says, and then goes on', async () => {
    const {world, tell, joined} = start({'!a:x': OWN, '!b:x': OWN})
    world.refuse = () => tooOften(10 * MINUTE)
    await soon()
    tell()
    await vi.advanceTimersByTimeAsync(9 * MINUTE)
    expect(joined()).toEqual(['!a:x'])
    world.refuse = () => null
    await vi.advanceTimersByTimeAsync(2 * MINUTE)
    expect(joined()).toEqual(['!a:x', '!a:x', '!b:x'])
  })

  it('doesn’t count a lost connection as a try, and does nothing without one', async () => {
    const {world, tell, joined} = start({'!a:x': OWN})
    world.refuse = offline
    await vi.advanceTimersByTimeAsync(12 * MINUTE)
    expect(joined().length).toBeGreaterThan(5)
    world.isLive = false
    const before = joined().length
    await vi.advanceTimersByTimeAsync(60 * MINUTE)
    expect(joined()).toHaveLength(before)
    Object.assign(world, {isLive: true, refuse: () => null})
    tell()
    await soon()
    expect(world.invited).toEqual({})
  })

  it('says nothing if another device was sooner', async () => {
    const {world} = start({'!a:x': OWN})
    world.refuse = id => {
      delete world.invited[id]
      return refusal(403)
    }
    await soon()
    expect(console.warn).not.toHaveBeenCalled()
  })

  it('doesn’t wait for ever for one', async () => {
    const {join, joined} = start({'!a:x': OWN, '!b:x': OWN})
    join.mockImplementationOnce(() => new Promise<never>(() => {}))
    await vi.advanceTimersByTimeAsync(2 * MINUTE + 1000)
    expect(joined()).toEqual(['!a:x', '!b:x'])
  })
})

it.each([null, 'bridge.example.org', '@bot'])('accepts none as long as the engine doesn’t say who sent it (%s)', async inviter => {
  const {world, joined} = start({'!a:x': inviter})
  await soon()
  expect(joined()).toEqual([])
  world.invited['!a:x'] = OWN
  await vi.advanceTimersByTimeAsync(MINUTE)
  expect(joined()).toEqual(['!a:x'])
})

it('goes by who sent it at that moment, not by who had sent one before', async () => {
  const {world, joined} = start({'!a:x': OWN, '!b:x': OWN})
  world.refuse = () => {
    world.invited['!b:x'] = OTHER
    return null
  }
  await soon()
  expect(joined()).toEqual(['!a:x'])
})

it('stops at once', async () => {
  const {joined, stop} = start({'!a:x': OWN, '!b:x': OWN})
  await vi.waitFor(() => expect(joined()).toHaveLength(1))
  stop()
  await vi.advanceTimersByTimeAsync(60 * MINUTE)
  expect(joined()).toEqual(['!a:x'])
})
