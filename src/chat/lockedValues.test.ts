import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {createEngineChat} from './engineChat'
import {fakeEngine, item, offline, refusal} from './engine.testing'
import {createLockedValues} from './lockedValues'
import {isMessage} from './message'

const ROOM = '!r:x'
const locked = (id: string, timestamp = 5) => item(id, {timestamp, content: {kind: 'unable_to_decrypt'}})
interface Page {
  chunk: unknown[]
  next_batch: string | null
}
const value = (id: string, time = 5) => ({type: 'm.room.encrypted', event_id: `$${id}`, origin_server_ts: time})

const open = (...pages: Page[]) => {
  const ask = vi.fn(async (): Promise<Page> => ({chunk: [], next_batch: null}))
  pages.forEach(page => ask.mockResolvedValueOnce(page))
  const {engine} = fakeEngine({timeline: {roomEventRelations: ask}, room_state: {eventsRaw: async () => [{event_id: '$create'}]}})
  const changed = vi.fn()
  let end = () => {}
  const putRight = createLockedValues({engine, onDispose: act => { end = act }}, changed)
  /** Those that are still messages. */
  const ids = (items: ReturnType<typeof item>[]) => {
    putRight(ROOM, items)
    return items.filter(isMessage).map(({id}) => id)
  }
  return {ask, changed, ids, end: () => end()}
}
const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

it('leaves out what’s locked and no message, once the server has said so, and nothing else', async () => {
  const {ask, changed, ids} = open({chunk: [value('b'), value('d'), null], next_batch: null})
  const items = [item('a'), locked('b'), locked('c'), item('d')]
  expect(ids(items)).toEqual(['a', 'b', 'c', 'd'])
  await settle()
  expect(changed).toHaveBeenCalledExactlyOnceWith(ROOM)
  expect(ids(items)).toEqual(['a', 'c', 'd'])
  expect(ask).toHaveBeenCalledOnce()
  expect(ids([...items, locked('e')])).toEqual(['a', 'c', 'd', 'e'])
  await settle()
  expect(ask, 'for one that’s new').toHaveBeenCalledTimes(2)
})

it('asks nothing where nothing is locked', () => {
  const {ask, ids} = open()
  expect(ids([item('a')])).toEqual(['a'])
  expect(ask).not.toHaveBeenCalled()
})

it('reads as far back as something is locked, and no further', async () => {
  const {ask, ids} = open({chunk: [value('z', 9)], next_batch: 'x'}, {chunk: [value('b', 5), value('y', 4)], next_batch: 'y'})
  ids([locked('b', 5)])
  await settle()
  expect(ids([locked('b', 5)])).toEqual([])
  expect(ask).toHaveBeenCalledTimes(2)
})

it('asks again by itself without an answer, but not after a refusal, nor after signing out', async () => {
  const {ask, changed, ids} = open()
  ask.mockRejectedValueOnce(offline()).mockResolvedValueOnce({chunk: [value('b')], next_batch: null}).mockRejectedValueOnce(refusal(403))
  expect(ids([locked('b')])).toEqual(['b'])
  await vi.advanceTimersByTimeAsync(20_000)
  expect(ask).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(ask).toHaveBeenCalledTimes(2)
  expect(changed).toHaveBeenCalledOnce()
  expect(ids([locked('b'), locked('c')])).toEqual(['c'])
  await vi.advanceTimersByTimeAsync(60_000)
  expect(ask).toHaveBeenCalledTimes(3)

  const gone = open()
  gone.ask.mockRejectedValue(offline())
  gone.ids([locked('b')])
  await settle()
  gone.end()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(gone.ask).toHaveBeenCalledOnce()
})

it('looks at what came while it was asking, and gives up on what’s very old', async () => {
  const {ask, ids} = open()
  ask.mockImplementation(async () => ({chunk: [value('new', 9)], next_batch: 'more'}))
  ids([locked('b')])
  ids([locked('b'), locked('c')])
  await settle()
  expect(ask).toHaveBeenCalledTimes(20)
})

it('doesn’t count as unread, or nobody could get past it', async () => {
  const items = [item('1', {timestamp: 1}), locked('v', 2), item('3', {timestamp: 3})]
  const {engine} = fakeEngine({
    account: {setReadReceipts: async () => null}, room_state: {eventsRaw: async () => [{event_id: '$create'}], accountData: async () => null},
    timeline: {subscribeRoomList: async () => ({subscription: 1}), subscribe: async () => ({subscription: 2, items}), unsubscribe: async () => null, roomEventRelations: async () => ({chunk: [value('v')], next_batch: null}), unreadDiagnostics: async () => ({main: {receipt_event_id: '$1'}, threads: []}), listThreads: async () => ({roots: [], next_batch: null})},
  })
  const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
  chat.messages(ROOM)
  await vi.advanceTimersByTimeAsync(1000)
  expect(chat.messages(ROOM).map(({eventId}) => eventId)).toEqual(['$1', '$3'])
  const unread = chat.reading.firstUnread(ROOM)
  await vi.advanceTimersByTimeAsync(5000)
  expect(await unread).toBe('$3')
  chat.dispose()
})
