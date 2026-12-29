import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {arrive, device, FRIEND, HOUR, ME, MINUTE, OWN, SERVER, stateOf, world, type World} from './bridgedChats.testing'
import {offline, tooOften} from './engine.testing'
import {createServer} from './reactionRule.testing'

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const isDone = ({direct, rules}: World, id: string) => [direct[FRIEND]?.includes(id) ?? false, rules.get(id) ?? null]

it('lists a chat of two with the friend and has it notify, but only once nothing came for ten minutes', async () => {
  const there = world(['!a:x'])
  device(there)
  for (let i = 0; i < 5; i++) {
    await pass(9 * MINUTE)
    arrive(there, '!a:x')
  }
  await pass(9 * MINUTE)
  expect(isDone(there, '!a:x')).toEqual([false, null])
  await pass(2 * MINUTE)
  expect(isDone(there, '!a:x')).toEqual([true, 'all'])
  expect(there.marked).toEqual(new Set(['!a:x']))
  expect(localStorage.length).toBe(0)
})

it('knows one by who wrote there as well, and asks the server about no other room', async () => {
  const there = world(['!a:x', '!silent:x'])
  there.isBridgeKnown = false
  device(there)
  arrive(there, '!a:x')
  await pass(12 * MINUTE)
  expect(isDone(there, '!a:x')).toEqual([true, 'all'])
  expect(new Set(there.asked)).toEqual(new Set(['!a:x']))
})

it('waits for messages that can’t be read yet as well', async () => {
  const there = world(['!a:x'])
  device(there)
  await pass(9 * MINUTE)
  arrive(there, '!a:x', {locked: true})
  await pass(5 * MINUTE)
  expect(isDone(there, '!a:x')).toEqual([false, null])
  await pass(8 * MINUTE)
  expect(isDone(there, '!a:x')).toEqual([true, 'all'])
})

it('doesn’t wait longer than a day for a chat that never rests, nor at all for one from long ago', async () => {
  const there = world(['!busy:x', '!old:x'])
  there.joinedAt.set('!old:x', Date.now() - 30 * 24 * HOUR)
  device(there)
  await pass(MINUTE)
  expect(isDone(there, '!old:x')).toEqual([true, 'all'])
  for (let i = 0; i < 23 * 12; i++) {
    await pass(5 * MINUTE)
    arrive(there, '!busy:x')
  }
  expect(isDone(there, '!busy:x')).toEqual([false, null])
  for (let i = 0; i < 13; i++) {
    await pass(5 * MINUTE)
    arrive(there, '!busy:x')
  }
  expect(isDone(there, '!busy:x')).toEqual([true, 'all'])
})

describe('when achat is closed in between', () => {
  it('counts the time if nothing came, once it’s been connected for a moment', async () => {
    const there = world(['!a:x'])
    const first = device(there)
    arrive(there, '!a:x')
    await pass(MINUTE)
    first.close()
    await pass(HOUR)
    device(there, {hearsAfter: 1000})
    await pass(5000)
    expect(isDone(there, '!a:x')).toEqual([false, null])
    await pass(MINUTE)
    expect(isDone(there, '!a:x')).toEqual([true, 'all'])
  })

  it('starts again if something came', async () => {
    const there = world(['!a:x'])
    const first = device(there)
    await pass(MINUTE)
    first.close()
    arrive(there, '!a:x')
    await pass(HOUR)
    device(there, {hearsAfter: 3000})
    await pass(9 * MINUTE)
    expect(isDone(there, '!a:x')).toEqual([false, null])
    await pass(2 * MINUTE)
    expect(isDone(there, '!a:x')).toEqual([true, 'all'])
  })

  it('finishes what was begun', async () => {
    const there = world(['!a:x'])
    there.refuse = what => (what === 'notify' ? offline() : null)
    const first = device(there)
    await pass(12 * MINUTE)
    expect(isDone(there, '!a:x')).toEqual([true, null])
    first.close()
    there.refuse = () => null
    device(there)
    await pass(MINUTE)
    expect(isDone(there, '!a:x')).toEqual([true, 'all'])
    expect(there.direct[FRIEND]).toEqual(['!a:x'])
  })
})

describe('what the person chose', () => {
  it.each(['mentions', 'mute'] as const)('stays: %s', async mode => {
    const there = world(['!a:x'])
    there.rules.set('!a:x', mode)
    device(there)
    await pass(12 * MINUTE)
    expect(isDone(there, '!a:x')).toEqual([true, mode])
  })

  it('stays after it was done once, on every device and after a restart', async () => {
    const there = world(['!a:x'])
    const first = device(there)
    await pass(12 * MINUTE)
    there.rules.delete('!a:x')
    there.direct = {}
    first.close()
    device(there)
    device(there)
    await pass(48 * HOUR)
    expect(isDone(there, '!a:x')).toEqual([false, null])
  })

  it('stays if they choose it while an answer about it is late', async () => {
    const there = world(['!a:x'])
    there.direct = {[FRIEND]: ['!a:x']}
    there.settingsTake = 90_000
    device(there)
    await pass(11 * MINUTE)
    there.rules.set('!a:x', 'mute')
    there.settingsTake = 0
    await pass(HOUR)
    expect([isDone(there, '!a:x'), [...there.marked]]).toEqual([[true, 'mute'], ['!a:x']])
  })

  it('is for all their direct chats, if those don’t notify', async () => {
    const there = world(['!a:x'])
    there.usual.direct = 'mentions'
    device(there)
    await pass(12 * MINUTE)
    expect(isDone(there, '!a:x')).toEqual([true, null])
  })

  it('isn’t written down again where everything notifies anyway', async () => {
    const there = world(['!a:x'])
    there.usual.group = 'all'
    device(there)
    await pass(12 * MINUTE)
    expect(isDone(there, '!a:x')).toEqual([true, null])
  })
})

it('leaves alone groups, requests, other people’s bridges, and chats in which it isn’t clear who the friend is', async () => {
  const there = world(['!group:x', '!request:x', '!theirs:x', '!three:x', '!a:x'])
  there.state.set('!group:x', stateOf({isGroup: true}))
  there.state.set('!request:x', stateOf({request: true}))
  there.state.set('!theirs:x', stateOf({server: 'other.example.org'}))
  there.state.set('!three:x', stateOf({more: [`@third:${SERVER}`]}))
  device(there)
  await pass(3 * HOUR)
  expect([Object.values(there.direct), [...there.rules]]).toEqual([[['!a:x']], [['!a:x', 'all']]])
  expect(there.asked.filter(id => id === '!group:x').length, 'a group stays one').toBe(1)
  expect(there.asked.length).toBeLessThan(15)
})

it('takes a request for a chat once the bridge says so', async () => {
  const there = world(['!a:x'])
  there.state.set('!a:x', stateOf({request: true}))
  device(there)
  await pass(30 * MINUTE)
  there.state.set('!a:x', stateOf())
  await pass(HOUR)
  expect(isDone(there, '!a:x')).toEqual([true, 'all'])
})

it('asks nothing while no server is named, and begins once one is', async () => {
  const there = world(['!a:x'])
  there.servers = []
  const {tell} = device(there)
  await pass(HOUR)
  expect(there.asked).toEqual([])
  there.servers = [SERVER]
  tell()
  await pass(11 * MINUTE)
  expect(isDone(there, '!a:x')).toEqual([true, 'all'])
})

describe('with many at once', () => {
  const ids = Array.from({length: 30}, (_, i) => `!${i}:x`)

  it('takes one after the other', async () => {
    const there = world(ids)
    device(there)
    await pass(15 * MINUTE)
    expect([there.direct[FRIEND].length, there.rules.size, there.most]).toEqual([30, 30, 1])
  })

  it('leaves the server alone for as long as it says', async () => {
    const there = world(ids)
    device(there)
    await pass(9 * MINUTE)
    there.refuse = () => tooOften(5 * MINUTE)
    await pass(2 * MINUTE)
    const before = there.asked.length
    expect(before).toBe(31)
    await pass(3 * MINUTE)
    expect(there.asked.length).toBe(before)
    there.refuse = () => null
    await pass(3 * MINUTE)
    expect(there.rules.size).toBe(30)
  })

  it('goes on with the others if one fails, and not for ever with that', async () => {
    const there = world(ids)
    there.refuse = (_, id) => (id === '!3:x' ? new Error('no') : null)
    device(there)
    await pass(15 * MINUTE)
    expect(there.rules.size).toBe(29)
    const before = there.writes
    await pass(48 * HOUR)
    expect(there.writes - before).toBeLessThan(10)
  })
})

it('does nothing without a connection', async () => {
  const there = world(['!a:x'])
  const {connect, cutOff} = device(there)
  await pass(MINUTE)
  cutOff()
  await pass(HOUR)
  expect(isDone(there, '!a:x')).toEqual([false, null])
  connect()
  await pass(MINUTE)
  expect(isDone(there, '!a:x')).toEqual([true, 'all'])
})

it('leaves a chat alone that the person left meanwhile, and stops when told to', async () => {
  const there = world(['!a:x', '!b:x'])
  const {tell, stop} = device(there)
  await pass(5 * MINUTE)
  there.gone.add('!a:x')
  tell()
  await pass(4 * MINUTE)
  stop()
  await pass(HOUR)
  expect(there.direct).toEqual({})
})

it('leaves a chat alone that the person leaves while it’s looked at', async () => {
  const there = world(['!a:x'])
  device(there)
  await pass(9 * MINUTE)
  there.refuse = (_, id) => {
    there.gone.add(id)
    return null
  }
  await pass(HOUR)
  expect([there.direct, there.asked.length]).toEqual([{}, 2])
})

it('asks nothing about spaces, rooms that are open to all, and those that were closed for a newer one', async () => {
  const there = world(['!space:x', '!closed:x', '!open:x'])
  there.open.add('!open:x')
  there.spaces.add('!space:x')
  there.closed.add('!closed:x')
  device(there)
  await pass(HOUR)
  expect(there.asked).toEqual([])
})

it('goes on for as long as the server is only busy', async () => {
  const there = world(['!a:x'])
  there.refuse = what => (what === 'direct' ? tooOften(MINUTE) : null)
  device(there)
  await pass(HOUR)
  there.refuse = () => null
  await pass(2 * MINUTE)
  expect(isDone(there, '!a:x')).toEqual([true, 'all'])
})

it('goes on with a chat in which this person wrote last', async () => {
  const there = world(['!a:x'])
  there.isBridgeKnown = false
  device(there)
  arrive(there, '!a:x')
  await pass(MINUTE)
  arrive(there, '!a:x', {by: ME})
  await pass(12 * MINUTE)
  expect(isDone(there, '!a:x')).toEqual([true, 'all'])
})

it('waits for the calm if nothing says when this person joined', async () => {
  const there = world(['!a:x'])
  there.joinedAt.set('!a:x', 'long ago' as never)
  device(there)
  await pass(5 * MINUTE)
  expect(isDone(there, '!a:x')).toEqual([false, null])
  await pass(6 * MINUTE)
  expect(isDone(there, '!a:x')).toEqual([true, 'all'])
})

describe('for what this person writes elsewhere', () => {
  it('it never rings: one rule each for encrypted messages and others, for the whole bridge', async () => {
    const there = world(['!a:x', '!b:x'])
    device(there)
    await pass(12 * MINUTE)
    expect(there.silent.map(({conditions: [, {value}]}) => value)).toEqual([OWN, OWN])
    expect(new Set(there.silent.map(({rule_id: id}) => id)).size).toBe(2)
  })

  it('silences nobody with whom they have a direct chat', async () => {
    const there = world(['!a:x'])
    there.direct = {[OWN]: ['!other:x']}
    device(there)
    await pass(12 * MINUTE)
    expect([there.silent, isDone(there, '!a:x')]).toEqual([[], [true, 'all']])
  })

  it('that comes first: a chat doesn’t notify before it’s so', async () => {
    const there = world(['!a:x'])
    there.refuse = what => (what === 'silence' ? new Error('no') : null)
    device(there)
    await pass(HOUR)
    expect(isDone(there, '!a:x')).toEqual([false, null])
  })

  it('leaves reactions alone', async () => {
    const there = world(['!a:x'])
    device(there)
    await pass(12 * MINUTE)
    const server = createServer(there.silent.map(rule => ({...rule, actions: []})))
    const reactions = server.device()
    await reactions.keep()
    expect([reactions.isOn(), reactions.isBlocked()]).toEqual([true, false])
  })
})

it('leaves nothing on the device for groups, and for chats that were done before, and asks about a group once for each start', async () => {
  const there = world(['!group:x', '!done:x'])
  there.state.set('!group:x', stateOf({isGroup: true}))
  there.marked.add('!done:x')
  for (let i = 0; i < 2; i++) {
    const {close} = device(there)
    for (const id of there.ids) arrive(there, id)
    await pass(HOUR)
    close()
  }
  expect([there.asked, localStorage.length]).toEqual([['!group:x', '!group:x'], 0])
})

it('looks again at the next start at a room of which the bridge hadn’t said yet what it is', async () => {
  const there = world(['!a:x'])
  there.state.set('!a:x', stateOf().filter(({type}) => type !== 'm.bridge'))
  const first = device(there)
  arrive(there, '!a:x')
  await pass(MINUTE)
  first.close()
  there.state.set('!a:x', stateOf())
  device(there)
  await pass(12 * MINUTE)
  expect(isDone(there, '!a:x')).toEqual([true, 'all'])
})

it('waits for the calm in a request that has just become a chat as well', async () => {
  const there = world(['!a:x'])
  there.state.set('!a:x', stateOf({request: true}))
  const rang = vi.fn()
  there.ring = rang
  device(there)
  arrive(there, '!a:x')
  await pass(50 * MINUTE)
  there.state.set('!a:x', stateOf())
  for (let i = 0; i < 25; i++) {
    await pass(MINUTE)
    arrive(there, '!a:x')
  }
  expect(rang).not.toHaveBeenCalled()
  await pass(HOUR)
  expect(isDone(there, '!a:x')).toEqual([true, 'all'])
})

it('stops with the next step of one that took too long, and does it again later', async () => {
  const there = world(['!a:x'])
  device(there)
  await pass(10 * MINUTE)
  expect(there.writes).toBe(0)
  // Two rules, the list, and what the engine does with that. After a minute it's given up.
  there.takes = 25_000
  await pass(2 * MINUTE)
  expect([there.writes, there.marked.size]).toEqual([4, 0])
  there.takes = 5
  await pass(HOUR)
  expect([there.direct[FRIEND], [...there.marked]]).toEqual([['!a:x'], ['!a:x']])
})
