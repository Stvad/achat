import fc from 'fast-check'
import {expect, it} from 'vitest'
import {fileInEvent, quotedPicture, sourceOfTiny} from './quotedPictures'

const odd = fc.oneof(fc.constant(undefined), fc.jsonValue())
const address = fc.constantFrom('mxc://x/a', 'mxc://x/b', '')
const file = fc.oneof(odd, fc.record({url: fc.oneof(address, odd), key: odd}, {requiredKeys: []}))
const info = fc.oneof(odd, fc.record({
  w: odd, h: odd, size: fc.oneof(odd, fc.nat(1_000_000)), mimetype: odd, thumbnail_url: fc.oneof(address, odd), thumbnail_file: file, blurhash: odd, 'xyz.amorgan.blurhash': fc.oneof(fc.constant('LEHV6nWB2yk8pyo0adR*.7kCMdnj'), odd),
}, {requiredKeys: []}))
const content = fc.oneof(odd, fc.record({
  msgtype: fc.oneof(fc.constantFrom('m.image', 'm.video', 'm.file', 'm.text'), odd), body: odd, filename: odd, url: fc.oneof(address, odd), file, info,
}, {requiredKeys: []}))
const type = fc.oneof(fc.constantFrom('m.room.message', 'm.sticker'), odd)

it('copes with whatever somebody wrote, and has nothing in it that they didn’t', () => {
  let [shown, small] = [0, 0]
  fc.assert(fc.property(type, content, (type, content) => {
    const found = fileInEvent(type, content, false)
    const picture = found && quotedPicture('!r:x', found)
    if (!picture) return
    shown++
    const written = content as {url?: unknown; file?: unknown; info?: {thumbnail_url?: unknown; thumbnail_file?: unknown} | null}
    const theirs = [written.url, written.info?.thumbnail_url, ...[written.file, written.info?.thumbnail_file].map(each => JSON.stringify(each))]
    const source = sourceOfTiny(picture)
    if (source !== null) {
      small++
      expect(theirs).toContain(source)
    }
    expect(source !== null || picture.attachment?.blurhash, 'there’s something to show').toBeTruthy()
  }), {numRuns: 2000})
  expect(Math.min(shown, small), 'or this tried nothing').toBeGreaterThan(50)
})

it('never has what its sender hid', () => {
  fc.assert(fc.property(type, content, (type, content) => {
    const found = fileInEvent(type, content, true)
    expect(found && quotedPicture('!r:x', found)).toBeNull()
  }))
})
