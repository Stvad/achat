import {expect, it, vi} from 'vitest'
import {createArrivals} from './arrivals'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'

const start = (typeOf: (eventId: string) => Promise<string>) => {
  const {engine, emit} = fakeEngine({timeline: {eventSource: async ({event_id: id}: {event_id: string}) => ({source: JSON.stringify({type: await typeOf(id)})})}})
  const heard: string[] = []
  const stop = createArrivals({engine} as unknown as ChatCore).watch(({eventId}) => {
    heard.push(eventId)
    if (eventId === '$bad') throw new Error('an extension’s')
  })
  const arrive = (eventId: string | null) => emit({type: 'notification', notification: {room_id: '!r:x', event_id: eventId, sender: '@ann:x', body: 'Hi', mention: false}})
  return {arrive, heard, stop}
}
const settle = () => new Promise(resolve => setTimeout(resolve))

it('tells of messages in the order they came, and not of reactions or invitations', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const slow = Promise.withResolvers<string>()
  const {arrive, heard} = start(async id => (id === '$slow' ? slow.promise : id === '$reaction' ? 'm.reaction' : 'm.room.encrypted'))
  for (const id of ['$bad', '$slow', '$reaction', null, '$last']) arrive(id)
  await settle()
  expect(heard).toEqual(['$bad'])
  slow.resolve('m.room.message')
  await settle()
  expect(heard).toEqual(['$bad', '$slow', '$last'])
})

it('takes what it can’t look up for a message, and tells nobody who has stopped listening meanwhile', async () => {
  const {arrive, heard, stop} = start(async () => { throw new Error('gone') })
  arrive('$one')
  await settle()
  arrive('$two')
  stop()
  await settle()
  expect(heard).toEqual(['$one'])
})
