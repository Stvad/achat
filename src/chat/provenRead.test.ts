import {beforeEach, expect, it, vi} from 'vitest'
import {EngineError} from '@/engine/engine'
import type {ChatCore} from './core'
import {createProvenRead} from './provenRead'
import type {ReadUpTo} from './reading'

// What the real engine says is in engine-tests/reading.test.ts. Here it's how often the server is asked, and what one that says nothing sensible leads to.

const NOW = 1_000_000
type Told = [content: object, at?: unknown]
const inThread = (at: unknown, threadId = '$root'): Told => [{msgtype: 'm.text', 'm.relates_to': {rel_type: 'm.thread', event_id: threadId}}, at]
const inRoom = (at: unknown): Told => [{msgtype: 'm.text', body: 'Hi'}, at]
/** What the server says of a message, by its id. */
let source: ReturnType<typeof vi.fn<(eventId: string) => Told | Promise<Told>>>
let said: Record<string, Told>
/** How far somebody has read by the server's word: in which place, or in all. */
let receipts: Record<string, string>
/** What the engine still counts in threads. */
let notifying: number
let here: ReadUpTo | undefined
/** How often the engine was asked how far somebody has read, and what it waits for before it answers. */
let positions: number
let slowly: Promise<void> | undefined
const known = new Map<string, {threadId: string; at: number; inPassing: boolean; notifying: boolean}>()
/** The order in which they came, of those that were loaded. */
let loaded: string[]
let areRead: ReturnType<typeof createProvenRead>
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
/** The engine has heard of these replies by itself. */
const tell = (replies: Record<string, number>) => Object.entries(replies).forEach(([id, at]) => known.set(id, {threadId: '$root', at, inPassing: false, notifying: true}))
const isRead = (eventIds: readonly string[], threadId?: string | null) => areRead({roomId: '!r', threadId, eventIds})
/** As notifications do: again and again, until the server was asked and has answered. An earlier answer no longer counts. */
const inTheEnd = async (...asked: Parameters<typeof isRead>) => {
  await pass(3000)
  let answer = await isRead(...asked)
  for (let i = 0; i < 6 && !answer; i++) {
    await pass(3000)
    answer = await isRead(...asked)
  }
  return answer
}
beforeEach(() => {
  vi.useFakeTimers({now: NOW})
  source = vi.fn(id => said[id]!)
  ;[said, receipts, notifying, here, loaded, positions, slowly] = [{}, {}, 0, undefined, [], 0, undefined]
  known.clear()
  const rpc = {timeline: {
    eventSource: async ({event_id: id}: {event_id: string}) => {
      const [content, at] = await source(id)
      return {source: JSON.stringify({content, origin_server_ts: at})}
    },
    // The time of reading, as the engine has it when it can't load what was read.
    unreadDiagnostics: async ({thread_roots: roots}: {thread_roots: string[]}) => {
      positions++
      await slowly
      return {main: {receipt_event_id: receipts.main ?? null, notifying: 5}, threads: roots.map(root => ({root_event_id: root, receipt_event_id: receipts[root] ?? null, receipt_timestamp: NOW, notifying}))}
    },
  }}
  areRead = createProvenRead({engine: {rpc}} as unknown as ChatCore, {
    replyOf: (_, id) => known.get(id) as never,
    comesAfter: (one, other) => {
      const [place, before] = [one, other].map(({eventId}) => loaded.indexOf(eventId!)) as [number, number]
      return place >= 0 && before >= 0 ? place > before : (one.at ?? 0) > (other.at ?? 0)
    },
  }, () => here)
  return () => { vi.useRealTimers() }
})

it.each([['a thread', '$root', inThread], ['the room itself', 'main', inRoom]])('goes by when messages in %s were sent, unless it’s the very one that was read', async (_, place, there) => {
  said = {$a: there(10), $early: there(9), $late: there(11), $odd: there('yesterday')}
  const threadId = place === 'main' ? null : place
  if (threadId) tell({$a: 10})
  expect(await inTheEnd(['$a'], threadId), 'nobody has read anything').toBe(false)
  receipts = {[place]: '$early'}
  expect(await inTheEnd(['$a'], threadId)).toBe(false)
  receipts = {[place]: '$odd'}
  expect(await inTheEnd(['$a'], threadId)).toBe(false)
  receipts = {[place]: '$late'}
  expect(await inTheEnd(['$a'], threadId)).toBe(true)
  expect(await inTheEnd(['$odd'], threadId), 'nobody knows when that was').toBe(false)
  receipts = {[place]: '$odd'}
  expect(await inTheEnd(['$odd'], threadId)).toBe(true)
})

it('goes by the order where that’s known, and by no time while the engine still counts something there, or that’s ahead', async () => {
  said = {$b: inThread(11), $ahead: inThread(NOW + 86_400_000)}
  tell({$a: 10})
  receipts = {$root: '$b'}
  notifying = 1
  expect(await inTheEnd(['$a'], '$root')).toBe(false)
  loaded = ['$b', '$a']
  notifying = 0
  expect(await inTheEnd(['$a'], '$root')).toBe(false)
  loaded = ['$a', '$b']
  notifying = 1
  expect(await inTheEnd(['$a'], '$root')).toBe(true)
  notifying = 0
  receipts = {$root: '$ahead'}
  expect(await inTheEnd(['$a'], '$root'), 'or it would hide all that comes').toBe(false)
})

it('also by what was read here, before the server hears of it', async () => {
  tell({$a: 10})
  here = {eventId: '$a', at: 10, told: 'later'}
  expect(await isRead(['$a'], '$root')).toBe(true)
  here = {eventId: '$b', at: 11}
  expect(await inTheEnd(['$a'], '$root')).toBe(true)
  here = {eventId: null, at: 99}
  expect(await isRead(['$a'], '$root'), 'nobody knows what that was').toBe(false)
})

it.each<[string, () => Told]>([
  ['what was deleted', () => [{}, 10]], ['what the server doesn’t give out', () => { throw Object.assign(new EngineError('timeline.event_source', 'No'), {errcode: 'M_NOT_FOUND'}) }],
  ['what a program said in passing', () => [{...inThread(10)[0], msgtype: 'm.notice'}, 10]],
])('nobody has to have read %s, but what came before it', async (_, answer) => {
  source.mockImplementation(id => (id === '$a' ? inThread(5) : answer()))
  const gone = Array.from({length: 6}, (_, i) => `$gone ${i}`)
  expect(await inTheEnd(gone, '$root')).toBe(true)
  expect(await inTheEnd(gone)).toBe(true)
  expect(await inTheEnd(['$a', ...gone], '$root')).toBe(false)
  expect(await inTheEnd(['$a', ...gone])).toBe(false)
})

it('looks at each place if it isn’t known where they were', async () => {
  said = {$a: inThread(1, '$one'), $b: inRoom(2), $c: inThread(3, '$two'), $d: inThread(4, '$one')}
  receipts = {main: '$b', $two: '$c', $one: '$a'}
  expect(await inTheEnd(['$a', '$b', '$c'])).toBe(true)
  expect(await inTheEnd(['$a', '$b', '$c', '$d'])).toBe(false)
  receipts = {main: '$b', $one: '$d'}
  expect(await inTheEnd(['$a', '$b', '$c', '$d'])).toBe(false)
  expect([await isRead([]), await isRead([], null)], 'and says nothing about nothing').toEqual([false, false])
})

it('goes by the last few, because pushes can overtake each other', async () => {
  said = Object.fromEntries(Array.from({length: 9}, (_, i) => [`$${i}`, inRoom(10 + i)]))
  receipts = {main: '$7'}
  expect(await inTheEnd(['$6', '$8', '$7'], null)).toBe(false)
  receipts = {main: '$8'}
  source.mockClear()
  expect(await inTheEnd(['$0', '$1', '$2', '$3', '$4', '$5', '$6', '$8', '$7'], null)).toBe(true)
  expect(source.mock.calls.flat().toSorted(), 'it knew the others').toEqual(['$4', '$5'])
})

it('asks the server about nothing that the engine tells of soon, and about no others while the newest is left', async () => {
  said = {$a: inThread(10)}
  receipts = {$root: '$x'}
  tell({$x: 11})
  for (const ms of [0, 1000, 1000]) {
    await pass(ms)
    expect(await isRead(['$a'], '$root')).toBe(false)
  }
  tell({$a: 10})
  await pass(3000)
  expect(await isRead(['$a'], '$root')).toBe(true)
  known.set('$steps', {threadId: '$root', at: 12, inPassing: true, notifying: false})
  expect(await isRead(['$steps'], '$root'), 'said in passing').toBe(true)
  expect(source).not.toHaveBeenCalled()
  said.$new = inThread(12)
  expect(await inTheEnd(['$old', '$new'], '$root')).toBe(false)
  expect(await inTheEnd(['$old', '$new'])).toBe(false)
  expect(source.mock.calls).toEqual([['$new']])
})

it('asks once about each message, however often it’s asked itself, and never waits for the answer', async () => {
  const ids = Array.from({length: 50}, (_, i) => `$${i}`)
  const answers: (() => void)[] = []
  source.mockImplementation(id => new Promise(resolve => answers.push(() => resolve(inRoom(1 + Number(id.slice(1)))))))
  receipts = {main: '$49'}
  let answer = false
  for (let i = 0; i < 600 && !answer; i++) {
    const asked = Promise.all([isRead(ids), isRead(ids.slice(0, 20))])
    await pass(0)
    expect(await Promise.race([asked, 'it waits'])).not.toBe('it waits')
    answer = (await asked)[0]
    if (i % 4 === 3) answers.splice(0).forEach(go => go())
    await pass(250)
  }
  expect(answer).toBe(true)
  expect(source.mock.calls.length, 'each once').toBe(50)
})

it('tries again what failed, but not at once', async () => {
  source.mockImplementation(() => { throw new Error('no connection') })
  receipts = {main: '$b'}
  for (let i = 0; i < 12; i++) {
    expect(await isRead(['$a'], null)).toBe(false)
    await pass(500)
  }
  expect(source).toHaveBeenCalledTimes(1)
  source.mockImplementation(id => inRoom(id === '$a' ? 10 : 11))
  await pass(10_000)
  expect(await inTheEnd(['$a'], null)).toBe(true)
})

it('goes by no time in a thread before the engine knows of the message: the clock it came from can be behind', async () => {
  said = {$a: inThread(9), $mine: inThread(10)}
  receipts = {$root: '$mine'}
  expect(await inTheEnd(['$a'], '$root')).toBe(false)
  tell({$a: 9})
  notifying = 1
  expect(await inTheEnd(['$a'], '$root'), 'it came later').toBe(false)
  notifying = 0
  expect(await inTheEnd(['$a'], '$root')).toBe(true)
})

it('goes by the order in which they came where several were sent at the same time', async () => {
  said = {$a: inRoom(10), $b: inRoom(10), $c: inRoom(10)}
  receipts = {main: '$b'}
  expect(await inTheEnd(['$a', '$b'], null)).toBe(true)
  expect(await inTheEnd(['$a', '$b', '$c'], null)).toBe(false)
})

it('asks once how far somebody has read, however many want to know and however long that takes, and again a little later', async () => {
  tell({$a: 10})
  const {promise, resolve} = Promise.withResolvers<void>()
  slowly = promise
  const all: Promise<boolean>[] = []
  for (let i = 0; i < 20; i++) {
    all.push(isRead(['$a'], '$root'))
    await pass(1000)
  }
  expect(positions).toBe(1)
  resolve()
  expect(new Set(await Promise.all(all))).toEqual(new Set([false]))
  await isRead(['$a'], '$root')
  expect(positions).toBe(1)
  receipts = {$root: '$a'}
  await pass(3000)
  expect([await isRead(['$a'], '$root'), positions]).toEqual([true, 2])
})

it('hears in a while that one was deleted which it had looked up', async () => {
  said = {$a: inRoom(10)}
  expect(await inTheEnd(['$a'], null)).toBe(false)
  said = {$a: [{}, 10]}
  await pass(5 * 60_000)
  expect(await inTheEnd(['$a'], null)).toBe(true)
  expect(source).toHaveBeenCalledTimes(2)
})

it('leaves the server alone for as long as it says', async () => {
  source.mockImplementation(() => { throw Object.assign(new EngineError('timeline.event_source', 'Slowly'), {retryAfterMs: 60_000}) })
  await inTheEnd(['$a'], null)
  await inTheEnd(['$b'], null)
  await pass(20_000)
  expect(source).toHaveBeenCalledTimes(1)
  await pass(30_000)
  await isRead(['$b'], null)
  await pass(0)
  expect(source).toHaveBeenCalledTimes(2)
})
