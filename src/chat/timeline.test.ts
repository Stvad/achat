import {afterEach, expect, it, vi} from 'vitest'
import {EngineError} from '@/engine/engine'
import {fakeEngine, item} from './engine.testing'
import {openTimeline} from './timeline'

afterEach(() => { vi.useRealTimers() })

it('keeps changes that arrive before the answer naming their subscription, and only its own', async () => {
  const {engine, emit} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: [item('a')], aggregations: []})}})
  const timeline = openTimeline(engine, '!r:x', async () => {})
  emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'push_back', value: item('b')}]})
  emit({type: 'timeline_diff', subscription: 8, diffs: [{op: 'clear'}]})
  await timeline.opened
  emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'push_back', value: item('c')}]})
  expect(timeline.items.map(({id}) => id)).toEqual(['a', 'b', 'c'])
})

it('has loaded a page only once its messages are there, even when the answer comes first', async () => {
  const {engine, emit} = fakeEngine({timeline: {
    subscribe: async () => ({subscription: 7, items: [item('b')]}),
    paginate: async () => ({reached_end: false, added: true}),
  }})
  const timeline = openTimeline(engine, '!r:x', async () => {})
  const loaded = vi.fn()
  const loading = timeline.loadOlder().then(loaded)
  await new Promise(resolve => setTimeout(resolve))
  expect(loaded).not.toHaveBeenCalled()
  emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'push_front', value: item('a')}]})
  await loading
  expect(timeline.items).toHaveLength(2)
})

it('loads one page at a time, whoever asks', async () => {
  const paginate = vi.fn(async () => ({reached_end: false, added: false}))
  const {engine} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: []}), paginate}})
  const timeline = openTimeline(engine, '!r:x', async () => {})
  await Promise.all([timeline.loadOlder(), timeline.loadOlder()])
  expect(paginate).toHaveBeenCalledTimes(1)
  await timeline.loadOlder()
  expect(paginate).toHaveBeenCalledTimes(2)
})

it('knows when a gap in syncing makes older messages exist again', async () => {
  const {engine, emit} = fakeEngine({timeline: {
    subscribe: async () => ({subscription: 7, items: [], aggregations: []}),
    paginate: async () => ({reached_end: true}),
  }})
  const timeline = openTimeline(engine, '!r:x', async () => {})
  await timeline.loadOlder()
  expect(timeline.reachedStart).toBe(true)
  emit({type: 'timeline_pagination', subscription: 7, reached_start: false})
  expect(timeline.reachedStart).toBe(false)
  await timeline.loadOlder()
  emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'clear'}, {op: 'append', values: [item('z')]}]})
  expect(timeline.reachedStart, 'before the engine says so').toBe(false)
})

it('stops listening and lets go of the subscription when closed', async () => {
  const unsubscribe = vi.fn(async () => null)
  const {engine, listeners} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: []}), unsubscribe}})
  const timeline = openTimeline(engine, '!r:x', async () => {})
  timeline.close()
  await timeline.opened
  await vi.waitFor(() => expect(unsubscribe).toHaveBeenCalledWith({subscription: 7}))
  expect(listeners.size).toBe(0)
})

/** A timeline whose first requests for a page fail for these reasons, one after another. */
const failing = (...reasons: object[]) => {
  const changed = vi.fn(async () => {})
  vi.useFakeTimers()
  const paginate = vi.fn(async () => {
    const reason = reasons.shift()
    if (reason) throw new EngineError('timeline.paginate', JSON.stringify(reason))
    return {reached_end: true, added: false}
  })
  const {engine, emit} = fakeEngine({timeline: {subscribe: async () => ({subscription: 7, items: []}), unsubscribe: async () => null, paginate}})
  return {paginate, changed, emit, timeline: openTimeline(engine, '!r:x', changed)}
}
const refusal = (retry_after_ms: number | null) => ({code: 'rate_limited', retry_after_ms})

it('asks a server that refuses again as soon as it said, not sooner', async () => {
  const {paginate, timeline} = failing(refusal(700), refusal(300))
  const loading = timeline.loadOlder()
  await vi.advanceTimersByTimeAsync(699)
  expect(paginate).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(paginate).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(300)
  await loading
  expect(paginate).toHaveBeenCalledTimes(3)
  expect(timeline.reachedStart).toBe(true)
})

it('waits longer each time when a server that refuses doesn’t say how long, or says not at all', async () => {
  const {paginate, timeline} = failing(refusal(null), refusal(0), refusal(null))
  const loading = timeline.loadOlder()
  await vi.advanceTimersByTimeAsync(499)
  expect(paginate).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(paginate).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(999)
  expect(paginate).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1 + 2000)
  await loading
  expect(paginate).toHaveBeenCalledTimes(4)
})

it.each([
  ['any other failure', [{code: 'unavailable'}], 1],
  ['a wait too long for someone to look at “Loading…”', [refusal(60_000)], 1],
  ['too many refusals in a row', Array.from({length: 20}, () => refusal(100)), 6],
])('leaves %s to whoever asked', async (_, reasons, tries) => {
  const {paginate, timeline} = failing(...reasons)
  const failed = expect(timeline.loadOlder()).rejects.toThrow()
  await vi.advanceTimersByTimeAsync(120_000)
  await failed
  expect(paginate).toHaveBeenCalledTimes(tries)
})

it('asks no more once it’s closed', async () => {
  const {paginate, timeline} = failing(refusal(700))
  const failed = expect(timeline.loadOlder()).rejects.toThrow()
  await vi.advanceTimersByTimeAsync(100)
  timeline.close()
  await vi.advanceTimersByTimeAsync(5000)
  await failed
  expect(paginate).toHaveBeenCalledTimes(1)
})

it('says that a page is held up while the server refuses it, and tells whoever listens', async () => {
  const {timeline, changed} = failing(refusal(700), {code: 'unavailable'})
  const failed = expect(timeline.loadOlder()).rejects.toThrow()
  expect(timeline.isHeldUp).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(timeline.isHeldUp).toBe(true)
  expect(changed).toHaveBeenCalledTimes(2) // opened, held up
  await vi.advanceTimersByTimeAsync(700)
  await failed
  expect(timeline.isHeldUp).toBe(false)
  expect(changed).toHaveBeenCalledTimes(3)
})

it('waits for the page to show, also when something else came while the server refused', async () => {
  const {timeline, paginate, emit} = failing(refusal(700))
  const loaded = vi.fn()
  const loading = timeline.loadOlder().then(loaded)
  await vi.advanceTimersByTimeAsync(1)
  emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'push_back', value: item('new')}]})
  paginate.mockResolvedValue({reached_end: false, added: true})
  await vi.advanceTimersByTimeAsync(700)
  expect(loaded).not.toHaveBeenCalled()
  emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'push_front', value: item('old')}]})
  await loading
})
