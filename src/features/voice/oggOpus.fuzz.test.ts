import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {webmToOgg} from './oggOpus'
import {checksum, readPages, webmBlock, webmHead} from './oggOpus.testing'
import {chrome, safari} from './recordings.testing'

/** How long one frame lasts, by the first five bits of its packet (RFC 6716, table 2). */
const FRAME_MS = [10, 20, 40, 60, 10, 20, 40, 60, 10, 20, 40, 60, 10, 20, 10, 20, 2.5, 5, 10, 20, 2.5, 5, 10, 20, 2.5, 5, 10, 20, 2.5, 5, 10, 20]
const MOST_MS = 120

/** Several alike after each other, as a browser records them. A page holds 255 segments of 255 bytes. */
const run = fc.record({
  config: fc.nat(31), frames: fc.integer({min: 1, max: 48}),
  size: fc.oneof(fc.constantFrom(2, 253, 254, 255, 256, 509, 510, 511, 1275), fc.integer({min: 2, max: 1300}), {weight: 1, arbitrary: fc.integer({min: 60_000, max: 61_200})}),
  times: fc.oneof(fc.integer({min: 1, max: 5}), fc.integer({min: 40, max: 110})),
})
type Run = typeof run extends fc.Arbitrary<infer T> ? T : never
const toPackets = (runs: readonly Run[]) => runs.flatMap(({config, frames, size, times}) => {
  const count = Math.min(frames, MOST_MS / FRAME_MS[config])
  return Array.from({length: size > 2000 ? 1 : times}, () => ({size, ms: FRAME_MS[config] * count, start: [(config << 3) | (count <= 2 ? count - 1 : 3), count]}))
}).map(({size, ms, start}, i) => ({ms, bytes: Uint8Array.from({length: size}, (_, at) => start[at] ?? (i + at * 7) & 255)}))

/** A cluster that doesn't say how long it is, as in a live recording. */
const CLUSTER = [0x1f, 0x43, 0xb6, 0x75, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]

fuzz('puts exactly the sound that was recorded into the Ogg, up to where the recording was cut off', 30, fc.property(
  fc.array(run, {minLength: 1, maxLength: 5}), fc.option(fc.nat(9999).map(n => n / 9999)), (runs, cut) => {
    const packets = toPackets(runs)
    const parts = [webmHead, ...packets.map(({bytes}, i) => [...(i % 50 ? [] : CLUSTER), ...webmBlock(bytes)])]
    const whole = Uint8Array.from(parts.flat())
    const end = cut === null ? whole.length : Math.floor(cut * whole.length)
    let at = webmHead.length
    const expected = packets.filter((_, i) => (at += parts[i + 1].length) <= end)
    if (!expected.length) return void expect(() => webmToOgg(whole.slice(0, end))).toThrow('Nothing was recorded.')

    const {ogg, durationMs} = webmToOgg(whole.slice(0, end))
    const pages = readPages(ogg)
    const [head, tags, ...sound] = pages
    expect([head.packets.length, tags.packets.length, String.fromCharCode(...tags.packets[0].subarray(0, 8))]).toEqual([1, 1, 'OpusTags'])
    const written = sound.flatMap(page => page.packets)
    expect(written.length).toBe(expected.length)
    expect(written.findIndex((packet, i) => Buffer.compare(packet, expected[i].bytes) !== 0), 'whole and in order').toBe(-1)
    expect(pages.map(({index}) => index)).toEqual(pages.map((_, i) => i))
    expect(pages.map(({flags}) => flags)).toEqual(pages.map((_, i) => (i === 0 ? 2 : i === pages.length - 1 ? 4 : 0)))
    expect(pages.findIndex(({crc, bytes}) => crc !== checksum(bytes)), 'every page has the right checksum').toBe(-1)
    let [count, ms] = [0, 0]
    for (const page of sound) {
      const before = ms
      for (const {ms: more} of expected.slice(count, count += page.packets.length)) ms += more
      expect(page.samples, 'the time so far').toBe(ms * 48)
      expect(ms - before, 'short enough to seek').toBeLessThanOrEqual(1000 + MOST_MS)
      expect(page.packets.length).toBeGreaterThan(0)
    }
    expect(durationMs).toBe(ms)
  }))

fuzz('makes Ogg of any recording, or says that it can’t', 300, fc.property(
  fc.oneof(fc.uint8Array({maxLength: 200}), fc.tuple(fc.constantFrom(chrome, safari), fc.array(fc.tuple(fc.nat(899), fc.nat(255)), {maxLength: 6}), fc.nat(900)).map(([recording, changes, length]) => {
    const damaged = recording.slice(0, length)
    changes.forEach(([at, byte]) => { if (at < length) damaged[at] = byte })
    return damaged
  })), webm => {
    try {
      const {ogg, durationMs} = webmToOgg(webm)
      expect(String.fromCharCode(...ogg.slice(0, 4))).toBe('OggS')
      expect(durationMs).toBeGreaterThanOrEqual(0)
    } catch (error) {
      expect((error as Error).message).toMatch(/^(Nothing was recorded|This browser records in a way)/)
    }
  }))
