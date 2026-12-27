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
const answers = {send: async () => {}} as unknown as ChatApi['answers']
const news = {room_id: ROOM, event_id: '$1', sender: '@bob:x', sender_name: 'Bob', body: 'hello', mention: false}

it('tells of each new message in its room, only what’s in it, until it’s over', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {engine, emit} = fakeEngine({})
  const chat = {arrivals: createArrivals({engine} as unknown as ChatCore)}
  const [here, own, last] = [vi.fn(), vi.fn(), vi.fn()]
  const layers = createLayers(resolveFacetRuntimeSync([newMessagesFacet.of({id: 'fails', hear: () => { throw new Error('no') }}), newMessagesFacet.of({id: 'own', hear: own})]))
  const guard = createGuard({onlyIn: ROOM, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  layers.set('one', {kind: 'room', rooms: [ROOM]}, bring(({newMessagesFacet: arrivals}) => arrivals.of({id: 'one', hear: async (...given) => {
    here(...given)
    throw new Error('later')
  }}), 'room', guard, () => {}))
  chat.arrivals.watch(() => { throw new Error('directly') })
  const stop = passOnArrivals(layers, {...chat, answers}, () => {})
  chat.arrivals.watch(last)
  const hear = (over: object) => emit({type: 'notification', notification: {...news, ...over}} as never)
  hear({})
  hear({room_id: OTHER, event_id: '$2'})
  hear({event_id: null})
  expect(here.mock.calls).toEqual([[{roomId: ROOM, eventId: '$1', senderId: '@bob:x', text: 'hello', mention: false} satisfies Arrival, {answer: expect.any(Function)}]])
  expect([own, last].map(each => each.mock.calls.map(([{eventId}]) => eventId as string))).toEqual([['$1', '$2'], ['$1', '$2']])
  await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.any(String), new Error('later')))
  stop()
  hear({})
  expect(own).toHaveBeenCalledTimes(2)
})

it('lets an extension answer where the person allowed it, by its name, and counts that', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {engine, emit} = fakeEngine({})
  const [send, count, tell] = [vi.fn(async () => {}), vi.fn(), vi.fn()]
  const layers = createLayers(resolveFacetRuntimeSync([]))
  const guard = createGuard({onlyIn: null, answersAs: roomId => (roomId === ROOM ? 'Away' : null), watched: act => act(), tell, onSlow: () => {}, onBroken: () => {}})
  const tried: string[] = []
  layers.set('one', {kind: 'person', rooms: null}, bring(({newMessagesFacet: arrivals}) => arrivals.of({id: 'one', hear: ({text}, {answer}) => { void answer(`You said ${text}`).then(() => tried.push('sent'), (e: Error) => tried.push(e.message)) }}), 'person', guard, () => {}))
  passOnArrivals(layers, {arrivals: createArrivals({engine} as unknown as ChatCore), answers: {...answers, send}}, count)
  for (const room_id of [ROOM, OTHER]) emit({type: 'notification', notification: {...news, room_id}} as never)
  await vi.waitFor(() => expect(tried).toHaveLength(2))
  expect(send.mock.calls).toEqual([[expect.objectContaining({roomId: ROOM, eventId: '$1'}), 'You said hello', 'Away', expect.any(Function)]])
  expect(count.mock.calls).toEqual([[ROOM]])
  expect(tell).toHaveBeenCalledOnce()
  count.mockImplementation(() => { throw new Error('too many') })
  emit({type: 'notification', notification: news} as never)
  await vi.waitFor(() => expect(tried.at(-1)).toBe('too many'))
  expect(send).toHaveBeenCalledOnce()
})

it('doesn’t let code answer that was stopped since it heard the message', async () => {
  const {engine, emit} = fakeEngine({})
  const send = vi.fn(async () => {})
  let isOn = true
  const guard = createGuard({onlyIn: null, isOn: () => isOn, answersAs: () => 'Away', watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  let late: (text: string) => Promise<void> = async () => {}
  const layers = createLayers(resolveFacetRuntimeSync([]))
  layers.set('one', {kind: 'person', rooms: null}, bring(({newMessagesFacet: arrivals}) => arrivals.of({id: 'one', hear: (_, {answer}) => { late = answer }}), 'person', guard, () => {}))
  passOnArrivals(layers, {arrivals: createArrivals({engine} as unknown as ChatCore), answers: {...answers, send}}, () => {})
  emit({type: 'notification', notification: news} as never)
  isOn = false
  await expect(late('hello')).rejects.toThrow('may not answer')
  expect(send).not.toHaveBeenCalled()
})

it('answers a message once, whatever an extension brings, and only where it was written', async () => {
  const {engine, emit} = fakeEngine({})
  const send = vi.fn(async () => {})
  const guard = createGuard({onlyIn: null, answersAs: roomId => (roomId === ROOM ? 'Away' : null), watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  const failed: string[] = []
  const hear = (arrival: Arrival, {answer}: {answer: (text: string) => Promise<void>}) => {
    try { arrival.roomId = OTHER } catch { failed.push('can’t be changed') }
    answer('hi').catch((e: Error) => failed.push(e.message))
  }
  const layers = createLayers(resolveFacetRuntimeSync([]))
  layers.set('one', {kind: 'person', rooms: null}, bring(({newMessagesFacet: arrivals}) => [arrivals.of({id: 'x', hear}), arrivals.of({id: 'y', hear})], 'person', guard, () => {}))
  passOnArrivals(layers, {arrivals: createArrivals({engine} as unknown as ChatCore), answers: {...answers, send}}, () => {})
  emit({type: 'notification', notification: news} as never)
  await vi.waitFor(() => expect(failed).toHaveLength(3))
  expect(failed.at(-1)).toContain('once')
  expect(send.mock.calls).toEqual([[expect.objectContaining({roomId: ROOM, eventId: '$1'}), 'hi', 'Away', expect.any(Function)]])
})
