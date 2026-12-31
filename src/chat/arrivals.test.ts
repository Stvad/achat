import {expect, it, onTestFinished, vi} from 'vitest'
import {createArrivals} from './arrivals'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'

const said = (sender: string, body: string) => JSON.stringify({type: 'm.room.message', sender, content: {msgtype: 'm.text', body}})

it('says who wrote a message also when the engine first has to ask a slow server for it, and gives up in the end', async () => {
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
  const answers = [6000, 60_000]
  const eventSource = () => new Promise(resolve => { setTimeout(resolve, answers.shift()!, {source: said('@b:x', 'and now?'), encrypted: false, encryption: null}) })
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

it('hands over the sender and the words of the message that it looked at, and says so when it can’t', async () => {
  const sources = [said('@b:x', 'at six'), JSON.stringify({type: 'org.example.poll', sender: '@b:x', content: {}})]
  const {engine, emit} = fakeEngine({timeline: {eventSource: async () => ({source: sources.shift()!, encrypted: false, encryption: null})}})
  const heard: unknown[] = []
  createArrivals({engine, rooms: () => [{room_id: '!r:x', encrypted: false}]} as unknown as ChatCore).watch(({senderId, text, trustIssue}) => heard.push([senderId, text, trustIssue?.text ?? null]))
  for (const id of ['$one', '$two']) emit({type: 'notification', notification: {room_id: '!r:x', event_id: id, sender: '@c:x', body: 'as the notification has it', mention: false}})
  await vi.waitFor(() => expect(heard).toHaveLength(2))
  expect(heard).toEqual([['@b:x', 'at six', null], ['@c:x', 'as the notification has it', 'Couldn’t check who sent this']])
})
