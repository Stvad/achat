import {beforeEach, afterEach, expect, it, vi} from 'vitest'
import type {ReactionGroup} from '@/engine/generated/protocol'
import type {Message} from './api'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {createOwnReactions} from './ownReactions'

const message = {eventId: '$m', roomId: '!r:x'} as Message
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

/** `ignores` says which calls do nothing, by their number. What the others do shows after `late`. */
const start = ({ignores = () => false, isLoaded = true, late = 0}: {ignores?: (call: number) => boolean; isLoaded?: boolean; late?: number} = {}) => {
  let isThere = false
  const now = () => item('m', {event_id: '$m', reactions: (isThere ? [{key: '👍', senders: ['@me:x']}] : []) satisfies ReactionGroup[]})
  const elsewhere = () => {
    isThere = !isThere
    emit({type: 'timeline_diff', subscription: 1, diffs: []})
  }
  const react = vi.fn(async () => {
    if (ignores(react.mock.calls.length)) return null
    if (late) setTimeout(elsewhere, late)
    else elsewhere()
    return null
  })
  const {engine, emit, listeners} = fakeEngine({messages: {react}})
  const [endings, changed]: [(() => void)[], ReturnType<typeof vi.fn>] = [[], vi.fn()]
  const own = createOwnReactions({engine, userId: '@me:x', item: () => (isLoaded ? now() : null), changed, onDispose: (act: () => void) => endings.push(act)} as unknown as ChatCore)
  return {own, react, elsewhere, changed, listeners, isThere: () => isThere, shown: () => own.shown(now()).reactions.length > 0, end: () => endings.forEach(act => act())}
}

it('tells the engine once of a single click, also where the message isn’t loaded', async () => {
  for (const isLoaded of [true, false]) {
    const {own, react, changed} = start({isLoaded})
    await own.toggle(message, '👍')
    await vi.advanceTimersByTimeAsync(60_000)
    expect([react.mock.calls, changed.mock.calls]).toEqual([[[{room_id: '!r:x', event_id: '$m', key: '👍'}]], []])
  }
})

it('tells it of a second click right away, shows that, and is done once it’s so', async () => {
  const {own, react, changed, shown, isThere} = start()
  await own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(50)
  const second = own.toggle(message, '👍')
  expect([shown(), changed.mock.calls]).toEqual([false, [['!r:x']]])
  await vi.advanceTimersByTimeAsync(0)
  await second
  expect([react.mock.calls.length, isThere()]).toEqual([2, false])
  await vi.advanceTimersByTimeAsync(10_000)
  expect(changed, 'from now on it’s as the engine has it').toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})

it('tells it again when that did nothing, however often it was clicked before', async () => {
  const {own, react, isThere} = start({ignores: call => call === 10 || call === 11})
  for (let i = 0; i < 9; i++) {
    void own.toggle(message, '👍')
    await vi.advanceTimersByTimeAsync(20)
  }
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(5000)
  expect([isThere(), react.mock.calls.length]).toEqual([false, 12])
})

it('gives up when the engine never does it, says so, and shows how it is', async () => {
  const {own, shown, react} = start({ignores: call => call > 1})
  await own.toggle(message, '👍')
  const failed = expect(own.toggle(message, '👍')).rejects.toThrow('The reaction didn’t get there')
  await vi.advanceTimersByTimeAsync(1000)
  expect(shown()).toBe(false)
  await vi.advanceTimersByTimeAsync(20_000)
  await failed
  expect([shown(), react.mock.calls.length]).toEqual([true, 7])
})

it('does so after a single click, too, but not once it has worked: then somebody may take it back elsewhere', async () => {
  const {own, react, isThere, elsewhere} = start({ignores: call => call === 1})
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(1000)
  expect([isThere(), react.mock.calls.length]).toEqual([true, 2])
  elsewhere()
  await vi.advanceTimersByTimeAsync(60_000)
  expect([isThere(), react.mock.calls.length]).toEqual([false, 2])
})

it('has as much patience after each click, and none left over once it’s right', async () => {
  const {own, react, isThere} = start({ignores: call => (call > 1 && call < 6) || call === 7, late: 40})
  await own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(100)
  const second = vi.fn()
  void own.toggle(message, '👍').then(second)
  await vi.advanceTimersByTimeAsync(300 + 600 + 1200 + 2400 + 100)
  expect([isThere(), react.mock.calls.length, second.mock.calls.length]).toEqual([false, 6, 1])
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(1000)
  expect([isThere(), react.mock.calls.length]).toEqual([true, 8])
})

it('fails like the engine does after a single click, and leaves nothing behind', async () => {
  const {own, react, listeners, end} = start()
  react.mockRejectedValueOnce(new Error('offline'))
  await expect(own.toggle(message, '👍')).rejects.toThrow('offline')
  void own.toggle(message, '👍')
  end()
  await vi.advanceTimersByTimeAsync(0)
  expect([listeners.size, vi.getTimerCount()]).toEqual([0, 0])
})
