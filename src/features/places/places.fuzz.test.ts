import fc from 'fast-check'
import {expect} from 'vitest'
import type {Place} from '@/chat/api'
import {toGeoUri, toSharedPlace} from '@/chat/places'
import type {TimelineItemContentView} from '@/engine/generated/protocol'
import {fuzz} from '@/fuzz.testing'
import {formatDistance, mapsHref} from './maps'

const number = fc.oneof(fc.double(), fc.integer(), fc.constantFrom(0, -0, NaN, Infinity, 90, -180, 1e-7), fc.anything())
const parameters = fc.array(fc.constantFrom('u=35', 'U=12.5', 'u=-1', 'u=1e99', 'u=x', 'crs=wgs84', 'crs=mars', 'x=1'), {maxLength: 3})
const uri = fc.oneof(fc.anything(), parameters.map(all => ['geo:1,2', ...all].join(';')), fc.array(fc.constantFrom('geo:', '1', '-2.5', ',', ';', 'u=', 'U=', 'crs=', 'wgs84', 'mars', '35', '1e9', '&', '%', '%zz', '\u202E'), {maxLength: 12}).map(all => all.join('')))
const degrees = fc.double({min: -90, max: 90, noNaN: true})
const content = fc.record({kind: fc.constantFrom('location', 'live_location'), latitude: fc.oneof(degrees, number), longitude: fc.oneof(degrees, number), geo_uri: uri, live: fc.boolean(), expires_at: fc.maxSafeNat(), updated_at: fc.option(fc.maxSafeNat())})

fuzz('makes a link to Google Maps, and nowhere else, of whatever someone calls a place', 500, fc.property(content, given => {
  const {place, live} = toSharedPlace(given as unknown as TimelineItemContentView)!
  if (live) for (const at of [live.until, live.updatedAt ?? 0]) expect(new Date(at).getTime()).not.toBeNaN()
  // On Mars the same numbers are somewhere else.
  if (typeof given.geo_uri === 'string' && given.geo_uri.startsWith('geo:1,2;crs=mars')) expect(place).toBeNull()
  if (!place) return
  const url = new URL(mapsHref(place))
  expect(url.origin + url.pathname).toBe('https://www.google.com/maps/search/')
  expect(url.searchParams.get('query')).toMatch(/^-?\d+\.\d{5},-?\d+\.\d{5}$/)
  if (place.accuracy !== null) expect(formatDistance(place.accuracy)).toMatch(/^\d+(\.\d)? k?m$/)
}))

const place: fc.Arbitrary<Place> = fc.record({
  latitude: fc.double({min: -90, max: 90, noNaN: true}), longitude: fc.double({min: -180, max: 180, noNaN: true}), accuracy: fc.option(fc.double({min: 0.1, max: 1e6, noNaN: true})),
})
fuzz('sends a place so that it comes back as the same one', 300, fc.property(place, sent => {
  const geoUri = toGeoUri(sent)
  expect(geoUri).toMatch(/^geo:-?\d+\.\d+,-?\d+\.\d+(;u=\d+)?$/)
  const [latitude, longitude] = geoUri.slice('geo:'.length).split(/[,;]/).map(Number)
  const {place: back} = toSharedPlace({kind: 'location', body: '', geo_uri: geoUri, latitude, longitude})!
  expect(Math.abs(back!.latitude - sent.latitude)).toBeLessThan(1e-5)
  expect(Math.abs(back!.longitude - sent.longitude)).toBeLessThan(1e-5)
  expect(back!.accuracy).toBe(sent.accuracy && Math.ceil(sent.accuracy))
}))
