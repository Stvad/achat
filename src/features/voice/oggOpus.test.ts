import {expect, it} from 'vitest'
import {webmToOgg} from './oggOpus'
import {chrome, safari} from './recordings.testing'

/** Reads Ogg pages back, as RFC 3533 has them. */
const readPages = (ogg: Uint8Array<ArrayBuffer>) => {
  const pages = []
  for (let at = 0; at < ogg.length;) {
    const view = new DataView(ogg.buffer, at)
    expect(new TextDecoder().decode(ogg.subarray(at, at + 4))).toBe('OggS')
    const sizes = [...ogg.subarray(at + 27, at + 27 + view.getUint8(26))]
    let start = at + 27 + sizes.length
    const packets: Uint8Array[] = []
    let length = 0
    for (const size of sizes) {
      length += size
      if (size === 255) continue
      packets.push(ogg.subarray(start, start + length))
      start += length
      length = 0
    }
    pages.push({flags: view.getUint8(5), samples: Number(view.getBigUint64(6, true)), index: view.getUint32(18, true), crc: view.getUint32(22, true), packets})
    at = start
  }
  return pages
}

it.each([{browser: 'Chrome', webm: chrome, packetMs: 60, count: 2}, {browser: 'Safari', webm: safari, packetMs: 2.5, count: 45}])('moves a recording from $browser into Ogg', ({webm, packetMs, count}) => {
  const {ogg, durationMs} = webmToOgg(webm)
  const [head, tags, ...sound] = readPages(ogg)
  expect(new TextDecoder().decode(head.packets[0].subarray(0, 8))).toBe('OpusHead')
  expect(new TextDecoder().decode(tags.packets[0].subarray(0, 8))).toBe('OpusTags')
  const packets = sound.flatMap(page => page.packets)
  expect(packets.length).toBe(count)
  expect(durationMs).toBe(packets.length * packetMs)
  expect([head.flags, tags.flags, sound.at(-1)!.flags]).toEqual([2, 0, 4])
  expect(sound.at(-1)!.samples).toBe(durationMs * 48)
  expect([head, tags, ...sound].map(page => page.index)).toEqual([head, tags, ...sound].map((_, i) => i))
  // Every packet is somewhere in the original, whole.
  const original = String.fromCharCode(...webm)
  packets.forEach(packet => expect(original).toContain(String.fromCharCode(...packet)))
})

// The smallest WebM there can be: codec data, then packets. 0xfc is 20 ms in one frame.
const webm = (...packets: number[][]) => Uint8Array.from([
  0x63, 0xa2, 0x81, 7, ...packets.flatMap(packet => [0xa3, 0x40 | ((packet.length + 4) >> 8), (packet.length + 4) & 255, 0x81, 0, 0, 0, ...packet]),
])

it('keeps packets whole whose size is a multiple of what one segment holds', () => {
  const packet = [0xfc, ...Array<number>(509).fill(7)]
  const [, , sound] = readPages(webmToOgg(webm(packet, [0xfc, 1])).ogg)
  expect(sound.packets.map(({length}) => length)).toEqual([510, 2])
})

it('starts a page for each second, and before one is full', () => {
  const pages = (count: number, size: number) => readPages(webmToOgg(webm(...Array.from({length: count}, () => [0xfc, ...Array<number>(size).fill(1)]))).ogg).slice(2)
  expect(pages(120, 10).map(({samples}) => samples / 48_000)).toEqual([1, 2, 2.4])
  expect(pages(50, 2000).every(({packets}) => packets.length <= 31)).toBe(true)
})

it('signs every page with the checksum players insist on', () => {
  const {ogg} = webmToOgg(webm([0xfc, 1, 2, 3]))
  const crc = (bytes: Uint8Array) => bytes.reduce((value, byte) => {
    let next = value ^ (byte << 24)
    for (let bit = 0; bit < 8; bit++) next = next & 0x80000000 ? (next << 1) ^ 0x04c11db7 : next << 1
    return next
  }, 0) >>> 0
  let at = 0
  for (const {crc: written, packets} of readPages(ogg)) {
    const length = 27 + ogg[at + 26] + packets.reduce((sum, packet) => sum + packet.length, 0)
    const page = ogg.slice(at, at + length)
    page.fill(0, 22, 26)
    expect(written).toBe(crc(page))
    at += length
  }
})

it('leaves out empty packets, and refuses several packed into one block', () => {
  expect(webmToOgg(webm([0xfc, 1], [], [0xfc, 1])).durationMs).toBe(40)
  const laced = webm([0xfc, 1])
  laced[laced.length - 3] = 0b010
  expect(() => webmToOgg(laced)).toThrow('doesn’t know')
})

it('says when there’s nothing in it', () => {
  expect(() => webmToOgg(new Uint8Array())).toThrow('Nothing was recorded.')
  expect(() => webmToOgg(webm())).toThrow('Nothing was recorded.')
  expect(() => webmToOgg(new TextEncoder().encode('not a recording at all'))).toThrow('Nothing was recorded.')
})
