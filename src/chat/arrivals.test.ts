import {expect, it, onTestFinished, vi} from 'vitest'
import {createArrivals} from './arrivals'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'

it('says who wrote a message also when the engine first has to ask a slow server for it, and gives up in the end', async () => {
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
  const answers = [6000, 60_000]
  const eventSource = () => new Promise(resolve => { setTimeout(resolve, answers.shift()!, {source: '{"type":"m.room.message"}', encrypted: false, encryption: null}) })
  const {engine, emit} = fakeEngine({timeline: {eventSource}})
  const heard: unknown[] = []
  createArrivals({engine, rooms: () => [{room_id: '!r:x', encrypted: false}]} as unknown as ChatCore).watch(({trustIssue}) => heard.push(trustIssue?.text ?? null))
  const arrive = (id: string) => emit({type: 'notification', notification: {room_id: '!r:x', event_id: id, sender: '@b:x', body: 'and now?', mention: false}})
  arrive('$one')
  await vi.advanceTimersByTimeAsync(7000)
  expect(heard).toEqual([null])
  arrive('$two')
  await vi.advanceTimersByTimeAsync(20_000)
  expect(heard).toEqual([null, 'Couldn’t check who sent this'])
})
