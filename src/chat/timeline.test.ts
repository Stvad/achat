import {expect, it, vi} from 'vitest'
import {fakeEngine, item} from './engine.testing'
import {openTimeline} from './timeline'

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
