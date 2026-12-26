import {expect, it} from 'vitest'
import {dragged, nextPreset, readSpeed, saveSpeed} from './speed'

it('steps through common speeds and back to normal', () => {
  const seen = [1]
  for (let i = 0; i < 4; i++) seen.push(nextPreset(seen.at(-1)!))
  expect(seen).toEqual([1, 1.5, 2, 3, 1])
})

it('goes to the next common speed from one in between', () => {
  expect([0.5, 1.2, 1.7, 2.9].map(nextPreset)).toEqual([1, 1.5, 2, 3])
})

it('changes by a tenth at a time while dragging, without rounding errors, and stops at the ends', () => {
  expect([0, 3, 8, 16, -8, 1000, -1000].map(px => dragged(1.5, px))).toEqual([1.5, 1.5, 1.6, 1.7, 1.4, 3, 0.5])
})

it('remembers the speed, and takes one saved by an earlier version', () => {
  localStorage.clear()
  expect(readSpeed()).toBe(1)
  saveSpeed(2.4)
  expect(readSpeed()).toBe(2.4)
  localStorage.setItem('achat.playback-speed', '2.75')
  expect(readSpeed()).toBe(2.8)
  localStorage.setItem('achat.playback-speed', 'fast')
  expect(readSpeed()).toBe(1)
})
