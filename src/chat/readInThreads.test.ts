import {beforeEach, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {createReadInThreads} from './readInThreads'
import type {ReadUpTo} from './reading'

// What the real engine says is in engine-tests/reading.test.ts. Here it's how often the server is asked, and what one that says nothing sensible leads to.

const ROOM = '!r'
const reply = (at: unknown) => ({origin_server_ts: at, content: {msgtype: 'm.text', 'm.relates_to': {rel_type: 'm.thread', event_id: '$root'}}})
let source: ReturnType<typeof vi.fn<(eventId: string) => object>>
let receipt: {receipt_event_id: string | null; receipt_timestamp: number | null}
let here: ReadUpTo | undefined
const known = new Map<string, {threadId: string; at: number; inPassing: boolean; notifying: boolean}>()
let areRead: ReturnType<typeof createReadInThreads>
beforeEach(() => {
  vi.useFakeTimers()
  source = vi.fn(() => reply(10))
  receipt = {receipt_event_id: null, receipt_timestamp: null}
  here = undefined
  known.clear()
  const rpc = {timeline: {
    eventSource: async ({event_id: id}: {event_id: string}) => ({source: JSON.stringify(source(id))}),
    unreadDiagnostics: async () => ({threads: [{root_event_id: '$root', ...receipt}]}),
  }}
  areRead = createReadInThreads({engine: {rpc}} as unknown as ChatCore, {
    replyOf: (_, id) => known.get(id) as never, comesAfter: (one, other) => (one.at ?? 0) > (other.at ?? 0),
  }, () => here)
  return () => { vi.useRealTimers() }
})

it('goes by when a message was sent, unless it’s the very one that was read', async () => {
  receipt = {receipt_event_id: '$x', receipt_timestamp: 9}
  expect(await areRead(ROOM, ['$a'])).toBe(false)
  receipt = {receipt_event_id: '$x', receipt_timestamp: 11}
  expect(await areRead(ROOM, ['$a'])).toBe(true)
  receipt = {receipt_event_id: '$a', receipt_timestamp: null}
  expect(await areRead(ROOM, ['$a'])).toBe(true)
})

it('also by what was read here, before the server hears of it', async () => {
  here = {eventId: '$a', at: 10, told: 'later'}
  expect(await areRead(ROOM, ['$a'])).toBe(true)
  here = {eventId: null, at: 99}
  expect(await areRead(ROOM, ['$a']), 'nobody knows what that was').toBe(false)
})

it('a message without a time was read only if the server names it', async () => {
  source.mockReturnValue(reply('yesterday'))
  receipt = {receipt_event_id: '$x', receipt_timestamp: 1e15}
  expect(await areRead(ROOM, ['$a'])).toBe(false)
})

it('nobody has to have read what a program said in passing', async () => {
  source.mockReturnValue({...reply(10), content: {...reply(10).content, msgtype: 'm.notice'}})
  expect(await areRead(ROOM, ['$a'])).toBe(true)
  known.set('$b', {threadId: '$root', at: 10, inPassing: true, notifying: false})
  source.mockClear()
  expect(await areRead(ROOM, ['$b'])).toBe(true)
  expect(source, 'achat knows it').not.toHaveBeenCalled()
})

it('asks the server about a message once in a while, also if that failed, and no further than it has to', async () => {
  source.mockImplementation(() => { throw new Error('no connection') })
  for (let i = 0; i < 5; i++) await expect(areRead(ROOM, ['$a', '$b'])).rejects.toThrow('no connection')
  expect(source.mock.calls).toEqual([['$b']])
  await vi.advanceTimersByTimeAsync(10_000)
  source.mockReturnValue(reply(10))
  expect(await areRead(ROOM, ['$a', '$b'])).toBe(false)
  expect(source.mock.calls).toEqual([['$b'], ['$b']])
})

it('says nothing about messages in the room itself, or that were deleted', async () => {
  for (const [id, content] of [['$inRoom', {msgtype: 'm.text'}], ['$deleted', {}]] as const) {
    source.mockReturnValue({origin_server_ts: 10, content})
    expect(await areRead(ROOM, [id])).toBe(true)
  }
})
