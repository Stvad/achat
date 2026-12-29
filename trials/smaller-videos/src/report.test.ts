import {expect, it} from 'vitest'
import {STEPS} from './plan'
import {inBackground, lines, newRun, speedBetween, type Run} from './report'

/** One percent every 100 ms, from 1000 on. */
const progress = Array.from({length: 101}, (_, i) => ({at: 1000 + i * 100, done: i / 100}))
const run = (rest: Partial<Run>): Run => ({...newRun(STEPS[0], 'library'), started: 1000, ended: 11_000, progress, ...rest})

it('says how much was done while the page was out of sight', () => {
  const behind = inBackground(run({hidden: [{from: 3000, to: 5000}, {from: 8000, to: 9000}]}))
  expect(behind?.seconds).toBe(3)
  expect(behind?.done).toBeCloseTo(0.3)
})

it('sees that it stood still', () => {
  const paused = progress.map(({at, done}) => ({at: done > 0.2 ? at + 60_000 : at, done}))
  expect(inBackground(run({progress: paused, ended: 71_000, hidden: [{from: 3000, to: 63_000}]}))).toEqual({seconds: 60, done: 0, wentOnFor: 0})
})

it('says for how long it went on, which on an iPhone is a moment', () => {
  const frozen = progress.map(({at, done}) => ({at: done > 0.2 ? at + 60_000 : at, done}))
  const behind = inBackground(run({progress: frozen, ended: 71_000, hidden: [{from: 1500, to: 62_000}]}))
  expect(behind?.wentOnFor).toBe(1.5)
  expect(behind?.done).toBeCloseTo(0.15)
  expect(lines(run({original: null, progress: frozen, ended: 71_000, hidden: [{from: 1500, to: 62_000}]})).join()).toContain('In the background: 60.5 s. It went on for 1.5 s and did 15 %, then stood still')
})

it('counts only what was out of sight during the work, also if it ended there', () => {
  expect(inBackground(run({hidden: [{from: 0, to: 900}, {from: 12_000, to: 13_000}]}))).toBeNull()
  const behind = inBackground(run({hidden: [{from: 6000, to: 20_000}]}))
  expect(behind?.seconds).toBe(5)
  expect(behind?.done).toBeCloseTo(0.5)
})

it('tells the speed at the beginning from that at the end', () => {
  const slower = progress.map(({at, done}) => ({at: done > 0.5 ? 6000 + (at - 6000) * 4 : at, done}))
  expect(speedBetween(slower, 20, 0, 0.25)).toBeCloseTo(2)
  expect(speedBetween(slower, 20, 0.75, 1)).toBeCloseTo(0.5)
  expect(speedBetween(slower, 20, 0.999, 1)).toBeNull()
})

it('says plainly that it failed, and how far it got', () => {
  expect(lines(run({progress: progress.slice(0, 44), failed: 'It was stopped.'})).at(-1)).toBe('FAILED at 43 %: It was stopped.')
})
