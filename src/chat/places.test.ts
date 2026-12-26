import {expect, it, vi} from 'vitest'
import type {TimelineItemContentView} from '@/engine/generated/protocol'
import type {Message} from './api'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {toMessage} from './message'
import {createPlaces, toGeoUri, toSharedPlace} from './places'

const NOW = 1_000_000
const read = (content: object) => toSharedPlace(content as TimelineItemContentView, NOW)
const pin = (over: object = {}) => read({kind: 'location', body: '', geo_uri: 'geo:37.8199,-122.4783', latitude: 37.8199, longitude: -122.4783, ...over})
const live = (over: object = {}) => read({kind: 'live_location', body: '', latitude: 1, longitude: 2, live: true, expires_at: NOW + 1, updated_at: NOW - 5, ...over})?.live

it('reads where a location is, and how exact that is', () => {
  expect(pin()).toEqual({place: {latitude: 37.8199, longitude: -122.4783, accuracy: null}, live: null})
  expect(pin({geo_uri: 'geo:37.8199,-122.4783;u=35'})?.place?.accuracy).toBe(35)
  expect(pin({geo_uri: 'geo:37.8199,-122.4783;crs=WGS84;U=35'})?.place?.accuracy).toBe(35)
  expect(read({kind: 'message', body: 'geo:1,2'})).toBeNull()
})

it.each([
  ['the engine couldn’t read', {latitude: null, longitude: null}],
  ['are off the map', {latitude: 91}],
  ['are no numbers', {longitude: '12'}],
  ['count from somewhere else', {geo_uri: 'geo:37.8,-122.4;crs=moon-2011'}],
])('says nothing of coordinates that %s', (_, over) => expect(pin(over)?.place).toBeNull())

it.each(['u=-3', 'u=x', 'u=1e99', 'u=', 'u=0'])('leaves out nonsense about how exact it is: %s', parameter =>
  expect(pin({geo_uri: `geo:1,2;${parameter}`})?.place).toMatchObject({accuracy: null}))

it('knows when a live location has ended, whether or not anyone said so', () => {
  expect(live()).toEqual({until: NOW + 1, updatedAt: NOW - 5, ended: false})
  expect(live({live: false})?.ended).toBe(true)
  expect(live({expires_at: NOW})?.ended).toBe(true)
  expect(live({latitude: null, longitude: null, updated_at: null})).toMatchObject({updatedAt: null, ended: false})
})

it('writes coordinates that every app can read', () => {
  expect(toGeoUri({latitude: 37.81990123, longitude: -122.4783, accuracy: 11.2})).toBe('geo:37.81990,-122.47830;u=12')
  expect(toGeoUri({latitude: 0.0000001, longitude: 0, accuracy: null})).toBe('geo:0.00000,0.00000')
})

it('names a place by the sender’s words, not by its coordinates', () => {
  const body = (text: string) => toMessage(item('a', {content: {kind: 'location', body: text, geo_uri: 'geo:1,2', latitude: 1, longitude: 2}}), '!r:x', '@me:x')
  expect(body('Location was shared at geo:1,2 as of today')).toMatchObject({kind: 'm.location', body: 'Location'})
  for (const written of ['geo:1,2', 'User Location geo:1,2;u=3 at 2026-01-01T00:00:00Z', 'Ann was at geo:1,2 as of Sat Nov 13', ' ']) expect(body(written)?.body).toBe('Location')
  expect(body('At the north door, not the south one (geo:1,2)')?.body).toBe('At the north door, not the south one (geo:1,2)')
  expect(body('The old lighthouse')?.body).toBe('The old lighthouse')
})

it('sends a place, also as an answer in a thread', async () => {
  const sendLocation = vi.fn(async () => null)
  const {engine} = fakeEngine({messages: {sendLocation}})
  const places = createPlaces({engine, item: () => item('q', {thread_root: '$root'})} as unknown as ChatCore)
  const place = {latitude: 1, longitude: 2, accuracy: null}
  await places.send('!r:x', {place})
  expect(sendLocation).toHaveBeenLastCalledWith({room_id: '!r:x', geo_uri: 'geo:1.00000,2.00000', body: expect.stringContaining('geo:1.00000,2.00000')})
  await places.send('!r:x', {place, replyTo: {eventId: '$q', inThread: true, mine: false, senderId: '@b:x'} as Message})
  expect(sendLocation).toHaveBeenLastCalledWith(expect.objectContaining({in_reply_to: '$q', thread_root: '$root'}))
})
