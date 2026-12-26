import {expect, it, vi} from 'vitest'
import type {Arrival, ChatApi} from '@/chat/api'
import type {ChatCore} from '@/chat/core'
import {createArrivals} from '@/chat/arrivals'
import {fakeEngine} from '@/chat/engine.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {passOnArrivals} from './arrivals'
import {newMessagesFacet} from './extensionPoints'
import {createGuard} from './extensions/guard'
import {createLayers} from './extensions/layers'
import {bring} from './extensions/offer'

const [ROOM, OTHER] = ['!a:x', '!b:x']
const news = {room_id: ROOM, event_id: '$1', sender: '@bob:x', sender_name: 'Bob', body: 'hello', mention: false}

it('tells of each new message in its room, without anything to send with, until it’s over', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {engine, emit} = fakeEngine({})
  const sendText = vi.fn(async () => {})
  const chat = {sendText, messages: () => [], reactions: {}, people: {}, rooms: () => [], arrivals: createArrivals({engine} as unknown as ChatCore)} as unknown as ChatApi
  const [here, own] = [vi.fn(), vi.fn()]
  const layers = createLayers(resolveFacetRuntimeSync([newMessagesFacet.of({id: 'fails', hear: () => { throw new Error('no') }}), newMessagesFacet.of({id: 'own', hear: own})]))
  const tell = vi.fn()
  const guard = createGuard({onlyIn: ROOM, watched: act => act(), tell, onSlow: () => {}, onBroken: () => {}})
  layers.set('one', {kind: 'room', rooms: [ROOM]}, bring(({newMessagesFacet: arrivals}) => arrivals.of({id: 'one', hear: (arrival, app) => {
    here(arrival)
    app.chat.sendText(ROOM, {body: 'on my way'}).catch(() => {})
  }}), 'room', guard, tell))
  const stop = passOnArrivals(layers, chat)
  const hear = (over: object) => emit({type: 'notification', notification: {...news, ...over}} as never)
  hear({})
  hear({room_id: OTHER, event_id: '$2', sender_name: null})
  hear({event_id: null})
  expect(here.mock.calls).toEqual([[{roomId: ROOM, eventId: '$1', senderId: '@bob:x', senderName: 'Bob', text: 'hello', mention: false} satisfies Arrival]])
  expect(own.mock.calls.map(([{eventId, senderName}]) => [eventId, senderName])).toEqual([['$1', 'Bob'], ['$2', '@bob:x']])
  await vi.waitFor(() => expect(tell).toHaveBeenCalledWith(expect.stringContaining('tried to send something by itself')))
  expect(sendText).not.toHaveBeenCalled()
  stop()
  hear({})
  expect(own).toHaveBeenCalledTimes(2)
})
