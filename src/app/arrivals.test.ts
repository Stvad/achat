import {expect, it, vi} from 'vitest'
import type {Arrival} from '@/chat/api'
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

it('tells of each new message in its room, only what’s in it, until it’s over', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {engine, emit} = fakeEngine({})
  const chat = {arrivals: createArrivals({engine} as unknown as ChatCore)}
  const [here, own, last] = [vi.fn(), vi.fn(), vi.fn()]
  const changes = (arrival: Arrival) => { arrival.text = 'made up' }
  const layers = createLayers(resolveFacetRuntimeSync([newMessagesFacet.of({id: 'fails', hear: () => { throw new Error('no') }}), newMessagesFacet.of({id: 'changes', hear: changes}), newMessagesFacet.of({id: 'own', hear: own})]))
  const guard = createGuard({onlyIn: ROOM, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  layers.set('one', {kind: 'room', rooms: [ROOM]}, bring(({newMessagesFacet: arrivals}) => arrivals.of({id: 'one', hear: async (...given) => {
    here(...given)
    throw new Error('later')
  }}), 'room', guard, () => {}))
  chat.arrivals.watch(() => { throw new Error('directly') })
  const stop = passOnArrivals(layers, chat)
  chat.arrivals.watch(last)
  const hear = (over: object) => emit({type: 'notification', notification: {...news, ...over}} as never)
  hear({})
  hear({room_id: OTHER, event_id: '$2'})
  hear({event_id: null})
  expect(here.mock.calls).toEqual([[{roomId: ROOM, eventId: '$1', senderId: '@bob:x', text: 'hello', mention: false} satisfies Arrival]])
  expect(own.mock.calls[0][0], 'whatever the one before it did').toEqual({roomId: ROOM, eventId: '$1', senderId: '@bob:x', text: 'hello', mention: false})
  expect([own, last].map(each => each.mock.calls.map(([{eventId}]) => eventId as string))).toEqual([['$1', '$2'], ['$1', '$2']])
  await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.any(String), new Error('later')))
  stop()
  hear({})
  expect(own).toHaveBeenCalledTimes(2)
})
