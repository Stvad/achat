import {beforeEach, expect, it, vi} from 'vitest'
import {EngineError} from '@/engine/engine'
import type {ChatCore} from './core'
import {createReadInThreads} from './readInThreads'
import type {ReadUpTo} from './reading'

// What the real engine says is in engine-tests/reading.test.ts. Here it's how often the server is asked, and what one that says nothing sensible leads to.

const ROOM = '!r'
const reply = (at: unknown, threadId = '$root') => ({origin_server_ts: at, content: {msgtype: 'm.text', 'm.relates_to': {rel_type: 'm.thread', event_id: threadId}}})
let source: ReturnType<typeof vi.fn<(eventId: string) => object | Promise<object>>>
let positions: ReturnType<typeof vi.fn<(threads: readonly string[]) => void>>
let receipt: {receipt_event_id: string | null; receipt_timestamp: number | null}
let here: ReadUpTo | undefined
const known = new Map<string, {threadId: string; at: number; inPassing: boolean; notifying: boolean}>()
let isCounted: boolean
let areRead: ReturnType<typeof createReadInThreads>
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
/** As notifications do: now, and again until the server was asked and has answered. */
const inTheEnd = async (eventIds: readonly string[]) => {
  let isRead = await areRead(ROOM, eventIds)
  for (let i = 0; i < 4 && !isRead; i++) {
    await pass(3000)
    isRead = await areRead(ROOM, eventIds)
  }
  return isRead
}
beforeEach(() => {
  vi.useFakeTimers()
  source = vi.fn(() => reply(10))
  positions = vi.fn()
  receipt = {receipt_event_id: null, receipt_timestamp: null}
  here = undefined
  known.clear()
  isCounted = false
  const rpc = {timeline: {
    eventSource: async ({event_id: id}: {event_id: string}) => ({source: JSON.stringify(await source(id))}),
    unreadDiagnostics: async ({thread_roots: roots}: {thread_roots: string[]}) => {
      positions(roots)
      return {threads: roots.map(root => ({root_event_id: root, ...receipt}))}
    },
  }}
  areRead = createReadInThreads({engine: {rpc}} as unknown as ChatCore, {
    replyOf: (_, id) => known.get(id) as never, isCountedAsRead: () => isCounted, comesAfter: (one, other) => (one.at ?? 0) > (other.at ?? 0),
  }, () => here)
  return () => { vi.useRealTimers() }
})

it('goes by when a message was sent, unless it’s the very one that was read', async () => {
  receipt = {receipt_event_id: '$x', receipt_timestamp: 9}
  expect(await inTheEnd(['$a'])).toBe(false)
  receipt = {receipt_event_id: '$x', receipt_timestamp: 11}
  expect(await areRead(ROOM, ['$a'])).toBe(true)
  receipt = {receipt_event_id: '$a', receipt_timestamp: null}
  expect(await areRead(ROOM, ['$a'])).toBe(true)
})

it('also by what was read here, before the server hears of it', async () => {
  here = {eventId: '$a', at: 10, told: 'later'}
  expect(await inTheEnd(['$a'])).toBe(true)
  here = {eventId: null, at: 99}
  expect(await areRead(ROOM, ['$a']), 'nobody knows what that was').toBe(false)
})

it('a message without a time was read only if the server names it', async () => {
  source.mockReturnValue(reply('yesterday'))
  receipt = {receipt_event_id: '$x', receipt_timestamp: 1e15}
  expect(await inTheEnd(['$a'])).toBe(false)
})

it('believes the engine’s count of a message that it knows, but only where the server says how far somebody has read', async () => {
  known.set('$a', {threadId: '$root', at: 1e15, inPassing: false, notifying: true}) // from a clock that’s ahead
  isCounted = true
  expect(await areRead(ROOM, ['$a'])).toBe(false)
  receipt = {receipt_event_id: '$x', receipt_timestamp: 9}
  expect(await areRead(ROOM, ['$a'])).toBe(true)
})

it.each<[string, () => object]>([
  ['what a program said in passing', () => ({...reply(10), content: {...reply(10).content, msgtype: 'm.notice'}})], ['what was deleted', () => ({content: {}})],
  ['what’s in the room itself', () => ({content: {msgtype: 'm.text', body: 'Hi'}})], ['what the server doesn’t give out', () => { throw Object.assign(new EngineError('timeline.event_source', 'No'), {errcode: 'M_NOT_FOUND'}) }],
])('nobody has to have read %s in a thread', async (_, answer) => {
  source.mockImplementation(answer)
  expect(await inTheEnd(['$a'])).toBe(true)
  expect(positions, 'then nobody has to say how far').not.toHaveBeenCalled()
})

it('asks the server about nothing that the engine tells of soon', async () => {
  receipt = {receipt_event_id: '$b', receipt_timestamp: 11}
  for (const ms of [0, 1000, 1000]) {
    await pass(ms)
    expect(await areRead(ROOM, ['$a', '$b'])).toBe(false)
  }
  known.set('$a', {threadId: '$root', at: 10, inPassing: false, notifying: true})
  known.set('$b', {threadId: '$root', at: 11, inPassing: false, notifying: true})
  await pass(3000)
  expect(await areRead(ROOM, ['$a', '$b'])).toBe(true)
  known.set('$c', {threadId: '$root', at: 12, inPassing: true, notifying: false})
  expect(await areRead(ROOM, ['$c']), 'said in passing').toBe(true)
  expect(source).not.toHaveBeenCalled()
})

it('asks once about each message, however often and by how many it’s asked itself, and never waits for the answer', async () => {
  const ids = Array.from({length: 50}, (_, i) => `$${i}`)
  const answers: (() => void)[] = []
  source.mockImplementation(id => new Promise(resolve => answers.push(() => resolve(reply(1 + Number(id.slice(1)))))))
  receipt = {receipt_event_id: '$49', receipt_timestamp: 50}
  let isRead = false
  for (let i = 0; i < 400 && !isRead; i++) {
    const asked = Promise.all([areRead(ROOM, ids), areRead(ROOM, ids.slice(0, 20))])
    await pass(0)
    expect(await Promise.race([asked, 'it waits'])).not.toBe('it waits')
    isRead = (await asked)[0]
    if (i % 4 === 3) answers.splice(0).forEach(answer => answer())
    await pass(250)
  }
  expect(isRead).toBe(true)
  expect(source.mock.calls.length, 'each once').toBe(50)
})

it('asks about no others while the newest is unread, and once for all threads', async () => {
  for (const [id, root, at] of [['$a', '$one', 1], ['$b', '$two', 2], ['$c', '$one', 3]] as const) source.mockImplementation(((before = source.getMockImplementation()!) => asked => (asked === id ? reply(at, root) : before(asked)))())
  expect(await inTheEnd(['$a', '$b', '$c'])).toBe(false)
  expect(source.mock.calls).toEqual([['$c']])
  positions.mockClear()
  receipt = {receipt_event_id: '$x', receipt_timestamp: 9}
  expect(await inTheEnd(['$a', '$b', '$c'])).toBe(true)
  expect(positions.mock.calls.at(-1)).toEqual([['$two', '$one']])
})

it('tries again what failed, but not at once', async () => {
  source.mockImplementation(() => { throw new Error('no connection') })
  for (let i = 0; i < 12; i++) {
    expect(await areRead(ROOM, ['$a'])).toBe(false)
    await pass(500)
  }
  expect(source).toHaveBeenCalledTimes(1)
  receipt = {receipt_event_id: '$a', receipt_timestamp: 10}
  source.mockReturnValue(reply(10))
  await pass(10_000)
  expect(await inTheEnd(['$a'])).toBe(true)
})
