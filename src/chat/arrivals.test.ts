import {describe, expect, it, onTestFinished, vi} from 'vitest'
import type {Arrival} from './api'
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

describe('what it hands over', () => {
  const MINE = {verification_state_now: 'Verified'}
  /** The notification says `heard`, and the message that's looked up is `source`. */
  const hear = async (source: object, heard: object = {}) => {
    const {engine, emit} = fakeEngine({timeline: {eventSource: async () => ({source: JSON.stringify({type: 'm.room.message', sender: '@b:x', ...source}), encrypted: true, encryption: JSON.stringify(MINE)})}})
    const listener = vi.fn<(arrival: Arrival) => void>()
    createArrivals({engine, rooms: () => [{room_id: '!r:x', encrypted: true}]} as unknown as ChatCore).watch(listener)
    emit({type: 'notification', notification: {room_id: '!r:x', event_id: '$one', sender: '@b:x', body: 'as the notification has it', mention: false, ...heard}})
    await vi.waitFor(() => expect(listener).toHaveBeenCalled())
    const {senderId, text, trustIssue} = listener.mock.lastCall![0]
    return [senderId, text, trustIssue?.text ?? null]
  }
  const text = (body: string) => ({content: {msgtype: 'm.text', body}})

  it('is the message that was looked at', async () => {
    expect(await hear(text('at six'))).toEqual(['@b:x', 'at six', null])
  })
  it('keeps the lines of a text', async () => {
    expect(await hear(text('milk\n\n  eggs'), {body: 'milk\n\n  eggs'})).toEqual(['@b:x', 'milk\n\n  eggs', null])
  })
  it('has no words of a poll, and still says whose it is', async () => {
    expect(await hear({type: 'org.example.poll', content: {}})).toEqual(['@b:x', '', null])
  })
  it('isn’t certain if somebody else wrote what was looked at', async () => {
    expect(await hear(text('at six'), {sender: '@c:x'})).toEqual(['@b:x', 'at six', 'Couldn’t check who sent this'])
  })
})
