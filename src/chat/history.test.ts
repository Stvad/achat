import {expect, it, vi} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {item} from './engine.testing'
import {createHistory} from './history'
import type {Timeline} from './timeline'

/** Loads one of `pages` at a time, the first one last. */
const setUp = (pages: TimelineItemView[][]) => {
  const left = [...pages]
  const items = left.pop()!
  const timeline = {items, opened: Promise.resolve(), get reachedStart() { return left.length === 0 },
    loadOlder: vi.fn(async () => { items.unshift(...left.pop()!) }), changesWithin: vi.fn(async () => false)}
  return {timeline, history: createHistory(() => timeline as unknown as Timeline)}
}

it('loads back to a message, and no further', async () => {
  const {timeline, history} = setUp([[item('a')], [item('b')], [item('c')], [item('d')]])
  expect(await history.loadBackTo('!r:x', '$d')).toBe('d')
  expect(timeline.loadOlder).not.toHaveBeenCalled()
  expect(await history.loadBackTo('!r:x', '$b')).toBe('b')
  expect(timeline.items.map(({id}) => id)).toEqual(['b', 'c', 'd'])
})

it('says so when it isn’t there, or was deleted and can’t be shown', async () => {
  const deleted = item('x', {content: {kind: 'redacted'}})
  await expect(setUp([[item('a')], [item('b')]]).history.loadBackTo('!r:x', '$gone')).rejects.toThrow('isn’t there')
  await expect(setUp([[deleted]]).history.loadBackTo('!r:x', '$x')).rejects.toThrow('isn’t there')
})

it('waits for messages that arrive after the start was reached', async () => {
  const {timeline, history} = setUp([[item('b')]])
  timeline.changesWithin.mockImplementationOnce(async () => {
    timeline.items.unshift(item('a'))
    return true
  })
  expect(await history.loadBackTo('!r:x', '$a')).toBe('a')
})

it('is done as soon as it’s there, whatever the page being loaded takes', async () => {
  const {timeline, history} = setUp([[item('a')], [item('c')]])
  timeline.loadOlder.mockReturnValue(new Promise(() => {}))
  timeline.changesWithin.mockImplementationOnce(async () => {
    timeline.items.unshift(item('b'))
    return true
  })
  expect(await history.loadBackTo('!r:x', '$b')).toBe('b')
  expect(timeline.loadOlder).toHaveBeenCalledOnce()
})

it('fails when a page does, also if something else changed just then', async () => {
  const {timeline, history} = setUp([[item('a')], [item('c')]])
  timeline.loadOlder.mockRejectedValue(new Error('offline'))
  timeline.changesWithin.mockResolvedValue(true)
  await expect(history.loadBackTo('!r:x', '$a')).rejects.toThrow('offline')
  expect(timeline.loadOlder).toHaveBeenCalledOnce()
})
