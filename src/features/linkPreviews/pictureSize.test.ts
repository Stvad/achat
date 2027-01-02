import fc from 'fast-check'
import {expect, it} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {pictureSize} from './pictureSize'

const bytesIn = (base64: string) => Uint8Array.from(atob(base64), char => char.charCodeAt(0))
/** The beginnings of pictures of 300 × 7 that Chromium has made. */
const MADE = {
  PNG: 'iVBORw0KGgoAAAANSUhEUgAAASwAAAAHCAYAAACyYXA0',
  JPEG: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAFA3PEY8MlBGQUZaVVBfeMiCeG5uePWvuZHI////////////////////////////////////////////////////2wBDAVVaWnhpeOuCguv/////////////////////////////////////////////////////////////////////////wAARCAAHASwDASIAAhEBAxEB',
  WebP: 'UklGRj4CAABXRUJQVlA4WAoAAAAwAAAAKwEABgAA',
}
const text = (words: string) => [...words].map(char => char.charCodeAt(0))

it.each(Object.entries(MADE))('knows how large a %s is', (_, beginning) => {
  expect(pictureSize(bytesIn(beginning))).toEqual({width: 300, height: 7})
})

it('knows the two simple kinds of WebP', () => {
  const webp = (kind: string, ...rest: number[]) => Uint8Array.from([...text('RIFF'), 0, 0, 0, 0, ...text(`WEBP${kind}`), 0, 0, 0, 0, ...rest])
  expect(pictureSize(webp('VP8 ', 0, 0, 0, 0x9D, 0x01, 0x2A, 300 & 255, 300 >> 8, 7, 0))).toEqual({width: 300, height: 7})
  const packed = (300 - 1) | ((7 - 1) << 14)
  expect(pictureSize(webp('VP8L', 0x2F, packed & 255, (packed >> 8) & 255, (packed >> 16) & 255, packed >>> 24))).toEqual({width: 300, height: 7})
})

it('knows nothing of other files, or of a part that’s too short', () => {
  expect(['GIF89a\x01\x00\x01\x00', '<svg/>', '', '\xFF\xD8\xFF'].map(words => pictureSize(Uint8Array.from(text(words))))).toEqual([null, null, null, null])
  for (const beginning of Object.values(MADE)) expect(pictureSize(bytesIn(beginning).subarray(0, 20))).toBeNull()
})

it.each([0x00, 0x01, 0xD0, 0xD8, 0xD9, 0xC3, 0xC8, 0xCC])('goes by no size in a JPEG after a mark that browsers may read in another way (%i)', mark => {
  const start = (side: number) => [0xFF, 0xC0, 0, 11, 8, side >> 8, side & 255, side >> 8, side & 255, 1]
  const jpeg = (...before: number[]) => Uint8Array.from([0xFF, 0xD8, ...before, ...start(40_000), ...start(7)])
  expect(pictureSize(jpeg())).toEqual({width: 40_000, height: 40_000})
  // As a length it would lead past the first size to the second.
  expect(pictureSize(jpeg(0xFF, mark, 0, 12))).toBeNull()
  expect(pictureSize(jpeg(0xFF, mark))).toBeNull()
  expect(pictureSize(jpeg(0xFF, 0xE0, 0, 1))).toBeNull()
})

fuzz('comes to an end with any bytes', 300, fc.property(fc.constantFrom(...Object.values(MADE), ''), fc.array(fc.oneof(fc.constant(0xFF), fc.nat(255)), {maxLength: 60}), fc.nat(60), (beginning, others, at) => {
  const bytes = [...bytesIn(beginning)]
  bytes.splice(at, others.length, ...others)
  const size = pictureSize(Uint8Array.from(bytes))
  if (size) expect(Math.min(size.width, size.height)).toBeGreaterThan(0)
}))
