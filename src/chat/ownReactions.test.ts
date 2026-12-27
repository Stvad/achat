import {beforeEach, afterEach, expect, it, vi} from 'vitest'
import type {ReactionGroup} from '@/engine/generated/protocol'
import type {Message, Reaction} from './api'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {createOwnReactions} from './ownReactions'

const message = {eventId: '$m', roomId: '!r:x', reactions: [] as Reaction[]} as unknown as Message
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

/** `ignores` says which calls do nothing, by their number. What the others do shows after `late`. */
const start = ({ignores = () => false, isInUsual = true, late = 0}: {ignores?: (call: number) => boolean; isInUsual?: boolean; late?: number} = {}) => {
  let isThere = false
  let content: object = {}
  const now = () => item('m', {event_id: '$m', ...content, reactions: (isThere ? [{key: '👍', senders: ['@me:x']}] : []) satisfies ReactionGroup[]})
  const remove = () => {
    [content, isThere] = [{content: {kind: 'redacted'}}, false]
    emit({type: 'timeline_diff', subscription: 1, diffs: []})
  }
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
  const takeBack = vi.fn(async () => false)
  const {engine, emit, listeners} = fakeEngine({messages: {react}})
  const [endings, changed]: [(() => void)[], ReturnType<typeof vi.fn>] = [[], vi.fn()]
  const own = createOwnReactions({engine, userId: '@me:x', changed, onDispose: (act: () => void) => endings.push(act)} as unknown as ChatCore, {inUsual: () => (isInUsual ? now() : null), takeBack})
  return {own, react, takeBack, elsewhere, remove, changed, listeners, isThere: () => isThere, shown: () => own.shown(now()).reactions.length > 0, end: () => endings.forEach(act => act())}
}

it('tells the engine once of a single click, in whatever list the message is', async () => {
  for (const isInUsual of [true, false]) {
    const {own, react, changed} = start({isInUsual})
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

it('doesn’t wait with the second click for the answer to the first, which can take long after it’s done', async () => {
  const {own, react, isThere} = start()
  const now = react.getMockImplementation()!
  react.mockImplementation(async () => {
    await now()
    return new Promise(() => {})
  })
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(50)
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(0)
  expect([react.mock.calls.length, isThere()]).toEqual([2, false])
})

it.each([['at once', 0], ['after the list has changed, and it changes back', 500]])('doesn’t repeat what fails %s', async (_, ms) => {
  const {own, react, elsewhere, shown} = start()
  await own.toggle(message, '👍')
  react.mockImplementation(async () => {
    if (ms) {
      elsewhere()
      await new Promise(resolve => setTimeout(resolve, ms))
      elsewhere()
    }
    throw new Error('offline')
  })
  const settled = vi.fn()
  const second = own.toggle(message, '👍').catch((error: Error) => error.message).finally(settled)
  await vi.advanceTimersByTimeAsync(50)
  expect(settled, 'at once').toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(20_000)
  expect([react.mock.calls.length, shown()]).toEqual([2, true])
  expect(await second).toBe(ms ? undefined : 'offline') // it had looked right
})

it('goes on after a failure if it was clicked again meanwhile', async () => {
  const {own, react, isThere} = start()
  const {promise, reject} = Promise.withResolvers<null>()
  react.mockReturnValueOnce(promise)
  const first = own.toggle(message, '👍').catch(() => {})
  void own.toggle(message, '👍')
  void own.toggle(message, '👍')
  reject(new Error('offline'))
  await first
  await vi.advanceTimersByTimeAsync(1000)
  expect([react.mock.calls.length, isThere()]).toEqual([2, true])
})

it('goes by the answer where the usual list doesn’t have the message, because others hear of it late', async () => {
  const {own, react, elsewhere} = start({isInUsual: false, ignores: () => true})
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(5000)
  elsewhere()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(react).toHaveBeenCalledTimes(1)
})

it('gives the engine a moment when it changes again after fast clicks', async () => {
  const {own, react, elsewhere, isThere} = start()
  await own.toggle(message, '👍')
  void own.toggle(message, '👍')
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(1000)
  elsewhere()
  await vi.advanceTimersByTimeAsync(200)
  elsewhere()
  await vi.advanceTimersByTimeAsync(20_000)
  expect([react.mock.calls.length, isThere()]).toEqual([1, true])
})

it('lets go when the message is deleted', async () => {
  const {own, react, remove, shown} = start()
  await own.toggle(message, '👍')
  void own.toggle(message, '👍')
  void own.toggle(message, '👍')
  remove()
  expect(shown()).toBe(false)
  await vi.advanceTimersByTimeAsync(20_000)
  expect([react.mock.calls.length, shown()]).toEqual([1, false])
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
  react.mockResolvedValue(null)
  void own.toggle(message, '👍')
  const second = own.toggle(message, '👍')
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(100)
  const told = react.mock.calls.length
  end()
  await second
  await vi.advanceTimersByTimeAsync(20_000)
  expect([listeners.size, vi.getTimerCount(), react.mock.calls.length]).toEqual([0, 0, told])
})

it('takes back one that came long after an old message without telling the engine, which would send it again', async () => {
  const {own, react, takeBack, shown} = start({isInUsual: false})
  takeBack.mockResolvedValueOnce(true)
  const old = {...message, reactions: [{key: '👍', count: 1, mine: true, by: ['@me:x']}]}
  await own.toggle(old, '👍')
  await vi.advanceTimersByTimeAsync(1000)
  expect([takeBack.mock.calls, react.mock.calls.length]).toEqual([[[old, '👍']], 0])
  void own.toggle(old, '👍')
  expect(shown()).toBe(true)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(react, 'and puts it there again').toHaveBeenCalledTimes(1)
})
