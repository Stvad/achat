import fc from 'fast-check'
import {expect, it} from 'vitest'
import type {UploadOnItsWay} from '@/chat/api'
import {fuzz} from '@/fuzz.testing'
import {barOf} from './uploadBar'

/** 8 MB at 400 kB a second is 20 s. All of it is out after half a second. */
const film: UploadOnItsWay = {size: 8e6, sent: 8e6, beganAt: 1000, allOutAt: 1500, isIn: false, usualSpeed: 400_000, goesOn: false}
const after = (seconds: number, over: Partial<UploadOnItsWay> = {}) => barOf({...film, ...over}, 1000 + seconds * 1000)

it('goes by the time that files usually take, once all is out', () => {
  expect(after(-1).share, 'heard of after the last look at the clock').toBe(0)
  expect(after(1).share).toBeCloseTo(.05)
  expect(after(10).share).toBeCloseTo(.5)
  expect([1, 7, 11, 18].map(seconds => after(seconds).words)).toEqual([
    'The server is taking it in, about 20 s more', 'The server is taking it in, about 15 s more',
    'The server is taking it in, a few seconds more', 'The server is taking it in, a few seconds more',
  ])
  expect(after(1, {size: 80e6, sent: 80e6}).words).toBe('The server is taking it in, about 4 min more')
})

it('says so when it takes longer, and still moves', () => {
  expect(after(21).words).toBe('The server is taking it in')
  expect(after(32).words).toBe('This is taking longer than usual')
  expect(after(60).share).toBeGreaterThan(after(50).share!)
})

it('goes by the bytes where those are what takes long', () => {
  const slow = {sent: 4e6, allOutAt: null}
  expect(after(60, slow)).toEqual({share: .45, words: 'Sending to the server'})
  expect(after(60, {allOutAt: 61_000, usualSpeed: 8e6}).share, 'nor does it jump once they’re out').toBeCloseTo(.9)
  expect(after(120, {allOutAt: 120_000}).words, 'the server isn’t late').toBe('The server is taking it in')
})

it('has no number without files before it', () => {
  expect(after(1, {usualSpeed: null})).toEqual({share: null, words: 'The server is taking it in'})
  expect(after(1, {usualSpeed: null, sent: 4e6, allOutAt: null}).share).toBe(.45)
})

it('says nothing about small files', () => {
  expect(after(.1, {size: 5e5, sent: 5e5}).words).toBeNull()
})

it('says what it means for the others once the message is out, whatever the size', () => {
  const words = (seconds: number, over: Partial<UploadOnItsWay> = {}) => barOf({...film, ...over}, 1000 + seconds * 1000, true).words
  expect([words(.2, {sent: 0, allOutAt: null}), words(1), words(60), words(1, {size: 10, usualSpeed: null})]).toEqual([
    'Still on its way. Keep achat on the screen.', 'Still on its way, about 20 s more. Keep achat on the screen.',
    'Still on its way, longer than usual. Keep achat on the screen.', 'Still on its way. Keep achat on the screen.',
  ])
})

it('asks nothing of people where it goes on by itself', () => {
  expect(barOf({...film, goesOn: true}, 2000, true).words).toBe('Still on its way, about 20 s more.')
})

it('is full once the server has it', () => {
  expect(after(9, {isIn: true})).toEqual({share: 1, words: 'The server has it'})
})

fuzz('always moves on, and is never full before the server has it', 300, fc.property(
  fc.record({size: fc.integer({min: 1e4, max: 1e8}), outMs: fc.integer({min: 0, max: 6e5}), usualSpeed: fc.option(fc.integer({min: 1e4, max: 1e7}))}),
  fc.array(fc.integer({min: 1, max: 1e4}), {minLength: 2, maxLength: 60}), ({size, outMs, usualSpeed}, steps) => {
    let [now, last] = [0, -1]
    for (const step of steps) {
      now += step
      const isOut = now >= outMs
      const {share} = barOf({size, sent: isOut ? size : size * now / outMs, beganAt: 0, allOutAt: isOut ? outMs : null, isIn: false, usualSpeed, goesOn: false}, now)
      if (share === null) {
        expect(isOut && usualSpeed === null).toBe(true)
        continue
      }
      expect(share).toBeGreaterThan(last)
      expect(share).toBeLessThan(1)
      last = share
    }
  }))
