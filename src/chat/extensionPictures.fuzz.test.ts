import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {parsePictures} from './extensionPictures'

// Anybody can write into a message what they like, in place of any part of a picture.

const good = {hash: 'a'.repeat(64), size: 9, url: 'mxc://x/a', w: 3, h: 4, mimetype: 'image/png', caption: 'Seeds'}
const file = {url: 'mxc://x/a', key: {k: 'a'.repeat(43)}, iv: 'a'.repeat(22), hashes: {sha256: 'a'.repeat(43)}}
const instead = fc.oneof(fc.jsonValue(), fc.constantFrom(undefined, 0, -1, 1e9, NaN, 'image/svg+xml', 'data:text/html,x', 'https://x/a', file, {...file, key: null}, {...file, iv: 'a'.repeat(1000)}))
const picture = fc.oneof({weight: 1, arbitrary: fc.jsonValue()}, {weight: 2, arbitrary: fc.constantFrom(good, {...good, url: undefined, file})},
  {weight: 4, arbitrary: fc.tuple(fc.constantFrom(...Object.keys(good), 'file', 'isEarlier'), instead).map(([name, value]) => ({...good, [name]: value}))})

fuzz('reads at most four small pictures out of anything, and the same again from what it read', 500, fc.property(fc.oneof(fc.jsonValue(), fc.array(picture, {maxLength: 7})), written => {
  const read = parsePictures(written)
  expect(read.length).toBeLessThanOrEqual(4)
  for (const {size, mimetype, caption = '', url, file} of read) {
    expect(size > 0 && size <= 1_000_000 && caption.length <= 200).toBe(true)
    expect(['image/png', 'image/jpeg', 'image/webp']).toContain(mimetype)
    expect((file ?? {url}).url).toMatch(/^mxc:\/\/[^/]+\/[^/]+$/)
  }
  expect(JSON.stringify(read).length).toBeLessThan(4 * 2500)
  expect(parsePictures(JSON.parse(JSON.stringify(read)))).toEqual(read)
}))
