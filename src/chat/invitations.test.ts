import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine, offline, refusal, tooOften} from './engine.testing'
import {createInvitations} from './invitations'

const MINUTE = 60_000
const [OWN, OTHER] = ['@bot:bridge.example.org', '@bea:example.org']
const [CHAT, REQUEST] = [{}, {'com.beeper.message_request': true}].map(more => ({protocol: {id: 'facebook'}, channel: {id: '7', ...more}}))

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** `invited` says who sent each invitation. */
const start = (invited: Record<string, string | null>, {servers = ['bridge.example.org'], left = [] as string[], spaces = [] as string[]} = {}) => {
  const asked: string[] = []
  const world = {before: async () => {}, beforeBridge: async () => {}, isOld: false, invited: {...invited}, isLive: true, refuse: (() => null) as (roomId: string) => Error | null, bridge: {} as Record<string, unknown[]>, content: {servers}}
  const listeners = new Set<() => void>()
  const tell = () => listeners.forEach(listener => listener())
  const {engine, emit} = fakeEngine({account: {
    data: async ({event_type}: {event_type: string}) => (event_type === 'dev.achat.left_rooms' ? {rooms: left} : world.content),
    setData: async ({event_type, content}: {event_type: string; content: never}) => { if (event_type !== 'dev.achat.left_rooms') world.content = content; return null },
  }, room_state: {eventsRaw: async ({room_id, event_type, state_key}: {room_id: string; event_type: string; state_key?: string}) =>
    (event_type === 'm.bridge' ? await world.beforeBridge() : null, event_type === 'm.room.member' && state_key !== '@me:x' ? [{sender: OWN, content: {membership: 'invite'}}] : event_type === 'm.bridge' ? (world.bridge[room_id] ?? []).map(content => ({content})) : [{sender: world.invited[room_id], content: {membership: world.isOld ? 'leave' : 'invite'}}])}})
  const rooms = () => Object.keys(world.invited).map(room_id => ({room_id, state: 'invited', room_kind: spaces.includes(room_id) ? 'space' : 'text'}))
  let [now, most] = [0, 0]
  const join = vi.fn(async ({address}: {address: string}, mayJoin: () => Promise<boolean>) => {
    await world.before()
    if (!await mayJoin()) return null
    asked.push(address)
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
  const stop = invitations.acceptWhere(({server, bridged}) => !!invitations.servers()?.includes(server) && !bridged?.isRequest)
  const joined = () => [...asked]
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
  const {world, tell, join} = start({'!a:x': OWN})
  const once = vi.fn(async ({address}: {address: string}) => address)
  join.mockImplementation(once)
  await soon()
  tell()
  await soon()
  expect([once.mock.calls.length, Object.keys(world.invited)]).toEqual([1, ['!a:x']])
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

  it('does nothing without a connection, and goes on once there is one', async () => {
    const {world, tell, joined} = start({'!a:x': OWN})
    world.refuse = () => {
      world.isLive = false
      return offline()
    }
    await vi.advanceTimersByTimeAsync(60 * MINUTE)
    expect(joined()).toEqual(['!a:x'])
    Object.assign(world, {isLive: true, refuse: () => null})
    tell()
    await soon()
    expect(world.invited).toEqual({})
  })

  it('doesn’t let the others wait for one that never gets an answer', async () => {
    const {world, joined} = start({'!bad:x': OWN, '!a:x': OWN, '!b:x': OWN})
    world.refuse = id => (id === '!bad:x' ? offline() : null)
    await vi.advanceTimersByTimeAsync(MINUTE + 5000)
    expect(joined().slice(0, 3)).toEqual(['!bad:x', '!a:x', '!b:x'])
    await vi.advanceTimersByTimeAsync(24 * 60 * MINUTE)
    expect(joined().filter(id => id === '!bad:x')).toHaveLength(5)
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
    expect(joined()).toEqual(['!b:x'])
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

it('looks again a second later if the list has it before the engine knows more, which takes a moment', async () => {
  const {world, joined} = start({'!a:x': null})
  await vi.advanceTimersByTimeAsync(20)
  world.invited['!a:x'] = OWN
  await vi.advanceTimersByTimeAsync(1000)
  expect(joined()).toEqual(['!a:x'])
})

it('tries again after a minute if joining fails after that', async () => {
  const {world, joined} = start({'!a:x': null})
  world.refuse = () => refusal(403)
  await vi.advanceTimersByTimeAsync(20)
  world.invited['!a:x'] = OWN
  await vi.advanceTimersByTimeAsync(1100)
  expect(joined()).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(MINUTE)
  expect(joined()).toHaveLength(2)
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

describe('while one waits for its turn to be accepted', () => {
  const meanwhile = async (what: (world: ReturnType<typeof start>) => void) => {
    const all = start({'!a:x': OWN})
    let isFirst = true
    all.world.before = async () => {
      if (isFirst) what(all)
      isFirst = false
      await Promise.resolve()
    }
    await soon()
    return all.joined()
  }
  it.each<[string, Parameters<typeof meanwhile>[0]]>([
    ['the person declines', ({invitations}) => invitations.noteLeft('!a:x')],
    ['somebody else’s takes its place', ({world}) => { world.invited['!a:x'] = OTHER }],
    ['it turns out to be a request', ({world}) => { world.bridge['!a:x'] = [REQUEST] }],
    ['the setting may have changed on another device', ({world, emit}) => {
      world.content = {servers: []}
      emit({type: 'account_data_changed', event_type: 'dev.achat.invitations'})
    }],
    ['achat ends', ({stop}) => stop()],
  ])('doesn’t accept it if %s', async (_, what) => {
    expect(await meanwhile(what)).toEqual([])
  })
  it('accepts it if nothing happens', async () => {
    expect(await meanwhile(() => {})).toEqual(['!a:x'])
  })
})

it('leaves the server alone also if the invitation is gone by the time it says so', async () => {
  const {world, tell, joined} = start({'!a:x': OWN})
  world.refuse = id => {
    delete world.invited[id]
    return tooOften(10 * MINUTE)
  }
  await soon()
  world.invited['!b:x'] = OWN
  tell()
  await vi.advanceTimersByTimeAsync(9 * MINUTE)
  expect(joined()).toEqual(['!a:x'])
})

it('says what the bridge says of the chat, and nothing where that makes no sense', async () => {
  const {world, invitations} = start({}, {servers: []})
  const said: Record<string, unknown> = {}
  const cases: [string, unknown[], unknown][] = [
    ['!chat:x', [CHAT], {isRequest: false}], ['!no:x', [{...CHAT, channel: {id: '7', 'com.beeper.message_request': false}}], {isRequest: false}],
    ['!request:x', [REQUEST], {isRequest: true}], ['!unclear:x', [{...CHAT, channel: {id: '7', 'com.beeper.message_request': 'no'}}], {isRequest: true}], ['!both:x', [CHAT, REQUEST], {isRequest: true}],
    ['!nothing:x', [], null], ['!taken-back:x', [{}], null], ['!half:x', [CHAT, {}], null], ['!channel:x', [{protocol: {id: 'facebook'}}], null], ['!protocol:x', [{channel: {id: '7'}}], null], ['!text:x', ['x'], null], ['!null:x', [null], null], ['!number:x', [{protocol: {id: 1}, channel: {id: 7}}], null],
  ]
  for (const [id, events] of cases) Object.assign(world, {invited: {...world.invited, [id]: OWN}, bridge: {...world.bridge, [id]: events}})
  invitations.acceptWhere(({roomId, bridged}) => {
    said[roomId] = bridged
    return false
  })
  await soon()
  expect(said).toEqual(Object.fromEntries(cases.map(([id, , bridged]) => [id, bridged])))
})

it.each([['fails', async () => { throw new Error('busy') }], ['never ends', () => new Promise<never>(() => {})]])('looks again later if looking at what the bridge says %s', async (_, how) => {
  const {world, joined} = start({'!a:x': OWN})
  world.beforeBridge = how
  await vi.advanceTimersByTimeAsync(10_000)
  expect(joined()).toEqual([])
  world.beforeBridge = async () => {}
  await vi.advanceTimersByTimeAsync(MINUTE + 5000)
  expect(joined()).toEqual(['!a:x'])
})

it('doesn’t take what it has from an earlier stay for an invitation', async () => {
  const {world, joined} = start({'!a:x': OWN})
  world.isOld = true
  await soon()
  expect(joined()).toEqual([])
})

it('accepts the same room only a few times an hour, if a bridge throws the person out and invites them again and again', async () => {
  const {world, tell, joined} = start({'!a:x': OWN})
  for (let i = 0; i < 50; i++) {
    await vi.advanceTimersByTimeAsync(100)
    world.invited['!a:x'] = OWN
    tell()
  }
  expect(joined()).toHaveLength(3)
  world.invited['!b:x'] = OWN
  tell()
  await soon()
  expect(joined().at(-1), 'others go on').toBe('!b:x')
  await vi.advanceTimersByTimeAsync(60 * MINUTE)
  tell()
  await soon()
  expect(joined().at(-1)).toBe('!a:x')
})
