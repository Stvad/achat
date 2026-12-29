import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {fakeEngine, item, offline, refusal} from './engine.testing'
import {createLockedValues} from './lockedValues'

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
  const changed = vi.fn(async () => {})
  const without = createLockedValues({engine, changed})
  return {ask, changed, ids: (items: ReturnType<typeof item>[]) => without(ROOM, items).map(({id}) => id)}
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

it('asks again later without an answer, but not after a refusal', async () => {
  const {ask, ids} = open()
  ask.mockRejectedValueOnce(offline()).mockRejectedValueOnce(refusal(403))
  const asked = async (ms: number) => {
    expect(ids([locked('b')])).toEqual(['b'])
    await vi.advanceTimersByTimeAsync(ms)
    return ask.mock.calls.length
  }
  expect(await asked(10_000)).toBe(1)
  expect(await asked(20_000)).toBe(1)
  expect(await asked(60_000)).toBe(2)
  expect(await asked(0)).toBe(2)
})
