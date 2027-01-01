import {afterEach, expect, it, vi} from 'vitest'
import {createConfirmed} from './confirmed'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'

afterEach(() => { vi.useRealTimers() })

const TYPE = 'm.room.encryption'
const setUp = (answer: () => Promise<object>) => {
  vi.useFakeTimers()
  const eventSource = vi.fn(answer)
  const changed = vi.fn()
  const confirms = createConfirmed({engine: fakeEngine({timeline: {eventSource}}).engine} as unknown as ChatCore, changed)
  return {eventSource, changed, confirms: () => confirms('!r:x', '$1', TYPE)}
}

it.each([
  [{source: JSON.stringify({type: TYPE}), encrypted: false}, true], [{source: JSON.stringify({type: TYPE}), encrypted: true}, false], [{source: '{"type":"m.room.encrypted"}', encrypted: false}, false],
])('asks once, and says so once it’s known: %j', async (answer, isIt) => {
  const {eventSource, changed, confirms} = setUp(async () => answer)
  expect([confirms(), confirms()]).toEqual([false, false])
  await vi.advanceTimersByTimeAsync(0)
  expect(confirms()).toBe(isIt)
  expect(changed.mock.calls).toEqual(isIt ? [['!r:x']] : [])
  expect(eventSource).toHaveBeenCalledOnce()
})

it('asks again after a while if there was no answer', async () => {
  const {eventSource, confirms} = setUp(async () => { throw new Error('gone') })
  confirms()
  await vi.advanceTimersByTimeAsync(59_000)
  confirms()
  expect(eventSource).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(1000)
  confirms()
  expect(eventSource).toHaveBeenCalledTimes(2)
})
