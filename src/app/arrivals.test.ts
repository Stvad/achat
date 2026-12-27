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
/** The type of each is looked up before anybody hears of it. */
const looked = () => new Promise(resolve => setTimeout(resolve))

it('ends one that takes too long over many messages at once, and not one that does so now and then', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const {engine, emit} = fakeEngine({timeline: {eventSource: async () => ({source: '{"type":"m.room.message"}'})}})
  const onSlow = vi.fn()
  const layers = createLayers(resolveFacetRuntimeSync([]))
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow, onBroken: () => {}})
  let heard = 0
  layers.set('one', {kind: 'person', rooms: null}, bring(({newMessagesFacet: arrivals}) => arrivals.of({id: 'one', hear: () => { heard++; now += 199 }}), 'person', guard, () => {}))
  const stop = passOnArrivals(layers, {arrivals: createArrivals({engine} as unknown as ChatCore)})
  const hear = (id: number) => emit({type: 'notification', notification: {...news, event_id: `$${id}`}} as never)
  for (let i = 0; i < 10; i++) {
    hear(i)
    await looked()
    now += 2000
  }
  expect([heard, onSlow.mock.calls.length]).toEqual([10, 0])
  for (let i = 10; i < 60; i++) hear(i)
  await looked()
  expect(onSlow).toHaveBeenCalledOnce()
  expect(heard, 'and hears no more').toBeLessThan(20)
  stop()
  vi.restoreAllMocks()
})

it('tells of each new message in its room, only what’s in it, until it’s over', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {engine, emit} = fakeEngine({timeline: {eventSource: async () => ({source: '{"type":"m.room.message"}'})}})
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
  await looked()
  expect(here.mock.calls).toEqual([[{roomId: ROOM, eventId: '$1', senderId: '@bob:x', text: 'hello', mention: false} satisfies Arrival]])
  expect(own.mock.calls[0][0], 'whatever the one before it did').toEqual({roomId: ROOM, eventId: '$1', senderId: '@bob:x', text: 'hello', mention: false})
  expect([own, last].map(each => each.mock.calls.map(([{eventId}]) => eventId as string))).toEqual([['$1', '$2'], ['$1', '$2']])
  await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.any(String), new Error('later')))
  stop()
  hear({})
  await looked()
  expect(own).toHaveBeenCalledTimes(2)
})
