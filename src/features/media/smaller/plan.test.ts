import fc from 'fast-check'
import {describe, expect, it} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {planFor, thinner, type Plan, type Source} from './plan'

const MB = 1_000_000
const LIMIT = 100 * 2 ** 20
/** As a phone writes it: 1080p with 17 Mbit/s. */
const video = (by: Partial<Source> = {}): Source => ({width: 1920, height: 1080, picturesPerSecond: 30, seconds: 20, size: 43 * MB, soundBitsPerSecond: 200_000, ...by})
const planned = (...given: Parameters<typeof planFor>) => planFor(...given) as Plan

describe('planFor', () => {
  it('makes what people choose, whichever way it’s held', () => {
    expect(planFor(video(), '1080', LIMIT)).toEqual({width: 1920, height: 1080, picturesPerSecond: null, bitsPerSecond: 5_000_000, size: 13 * MB})
    expect(planFor(video({width: 2160, height: 3840}), '720', LIMIT)).toMatchObject({width: 720, height: 1280, bitsPerSecond: 2_500_000})
    expect(planFor(video(), 'original', LIMIT)).toBeNull()
  })
  it('leaves alone what wouldn’t get much smaller', () => {
    expect(planFor(video({size: 14 * MB}), '1080', LIMIT)).toBeNull()
    expect(planFor(video({size: 14 * MB}), '720', LIMIT)).not.toBeNull()
  })
  it('never makes a small one larger, and gives it fewer bits', () => {
    const {width, height, bitsPerSecond} = planned(video({width: 640, height: 360}), '1080', LIMIT)
    expect([width, height]).toEqual([640, 360])
    expect(bitsPerSecond).toBeLessThan(1_500_000)
  })
  it('leaves out pictures of what has very many', () => {
    expect(planned(video({picturesPerSecond: 59.94}), '1080', LIMIT).picturesPerSecond).toBe(30)
    expect(planned(video({picturesPerSecond: 30.2}), '1080', LIMIT).picturesPerSecond).toBeNull()
  })
  it('gives a long one fewer bits, then fewer pixels, and in the end gives up', () => {
    const long = (minutes: number) => planFor(video({seconds: minutes * 60, size: minutes * 120 * MB}), '1080', LIMIT)
    expect(long(4)).toMatchObject({height: 1080, bitsPerSecond: 3_015_633})
    expect(long(8)).toMatchObject({height: 720})
    expect(long(20)).toMatchObject({height: 480})
    expect(long(60)).toBe('too long')
  })
  it('sends a very long one that fits as it is', () => {
    expect(planFor(video({seconds: 3600, size: 90 * MB}), '1080', LIMIT)).toBeNull()
  })
  it('makes one smaller that’s barely too large, however little that saves', () => {
    expect(planFor(video({seconds: 170, size: LIMIT + 1}), '1080', LIMIT)).toMatchObject({height: 1080})
  })
  fuzz('fits the server, and is never more than there was', 300, fc.property(fc.record({
    width: fc.integer({min: 2, max: 8000}), height: fc.integer({min: 2, max: 8000}), picturesPerSecond: fc.integer({min: 1, max: 240}), seconds: fc.integer({min: 1, max: 10_000}),
    size: fc.integer({min: 1000, max: 4e9}), soundBitsPerSecond: fc.integer({min: 0, max: 300_000}),
  }), fc.constantFrom('1080' as const, '720' as const), fc.option(fc.integer({min: MB, max: 200 * MB})), (source, wanted, limit) => {
    const plan = planFor(source, wanted, limit)
    const isTooLarge = limit !== null && source.size > limit
    if (plan === null || plan === 'too long') {
      expect(plan).toBe(isTooLarge ? 'too long' : null)
      return
    }
    expect(plan.size).toBeLessThanOrEqual(isTooLarge ? limit : 0.8 * source.size)
    if (limit !== null) expect(plan.size).toBeLessThanOrEqual(limit)
    expect(plan.width).toBeLessThanOrEqual(source.width + 1)
    expect(Math.min(plan.width, plan.height)).toBeLessThanOrEqual(Number(wanted))
    expect([plan.width % 2, plan.height % 2]).toEqual([0, 0])
    expect(plan.bitsPerSecond).toBeGreaterThan(0)
  }))
})

it('thinner keeps at most so many pictures a second, evenly', () => {
  const kept = (perSecond: number, wanted: number | null) => Array.from({length: perSecond}, (_, i) => i / perSecond).filter(thinner(wanted))
  expect(kept(60, 30)).toEqual(Array.from({length: 30}, (_, i) => i / 30))
  expect(kept(240, 30)).toHaveLength(30)
  expect(kept(24, 30)).toHaveLength(24)
  expect(kept(60, null)).toHaveLength(60)
})
