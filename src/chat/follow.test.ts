import {expect, it, vi} from 'vitest'
import type {Engine} from '@/engine/engine'
import type {CoreEvent, SubscriptionId} from '@/engine/generated/protocol'
import {follow} from './follow'

const fakeEngine = () => {
  const listeners = new Set<(event: CoreEvent) => void>()
  const unsubscribe = vi.fn(async () => null)
  const engine = {
    onEvent: (listener: (event: CoreEvent) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    rpc: {timeline: {unsubscribe}},
  } as unknown as Engine
  const emit = (subscription: number, name: string) => [...listeners].forEach(listener => listener({type: name, subscription} as unknown as CoreEvent))
  return {engine, emit, unsubscribe, listeners}
}
const answer = (subscription: number) => ({subscription: subscription as unknown as SubscriptionId})

it('passes on its own events in order, with those from before the answer after the first state', async () => {
  const {engine, emit} = fakeEngine()
  const seen: string[] = []
  const request = Promise.withResolvers<ReturnType<typeof answer>>()
  const {started} = follow(engine, () => request.promise, () => seen.push('first state'), event => seen.push(event.type))
  emit(7, 'early')
  emit(8, 'someone else’s')
  request.resolve(answer(7))
  await started
  emit(7, 'later')
  emit(8, 'someone else’s')
  expect(seen).toEqual(['first state', 'early', 'later'])
})

it('lets go when stopped, even before the answer', async () => {
  const {engine, emit, unsubscribe} = fakeEngine()
  const onEvent = vi.fn()
  const {started, stop} = follow(engine, async () => answer(7), () => {}, onEvent)
  stop()
  await started
  await vi.waitFor(() => expect(unsubscribe).toHaveBeenCalledWith({subscription: 7}))
  emit(7, 'late')
  expect(onEvent).not.toHaveBeenCalled()
})

it('stops listening when the engine refuses', async () => {
  const {engine, listeners} = fakeEngine()
  const {started} = follow(engine, async () => { throw new Error('no such room') }, () => {}, () => {})
  await expect(started).rejects.toThrow('no such room')
  expect(listeners.size).toBe(0)
})
