import {expect, it} from 'vitest'
import {STEPS} from './plan'
import {inBackground, lines, newRun, speedBetween, type Run} from './report'

/** One percent every 100 ms, from 1000 on. */
const progress = Array.from({length: 101}, (_, i) => ({at: 1000 + i * 100, done: i / 100}))
const run = (rest: Partial<Run>): Run => ({...newRun(STEPS[0], 'library'), started: 1000, ended: 11_000, progress, ...rest})

/** The same, but the phone stops everything for a minute once `done` is reached. */
const frozenAt = (done: number) => progress.map(each => ({...each, at: each.done > done ? each.at + 60_000 : each.at}))

it('says how much was done while the page was out of sight', () => {
  const behind = inBackground(run({hidden: [{from: 3000, to: 5000}, {from: 8000, to: 9000}]}))
  expect(behind).toMatchObject({seconds: 3, stoodStill: 0})
  expect(behind?.done).toBeCloseTo(0.3)
})

it('sees that it stood still, and for how long it went on before', () => {
  const frozen = run({progress: frozenAt(0.2), ended: 71_000, hidden: [{from: 1500, to: 62_000}]})
  expect(inBackground(frozen)).toMatchObject({seconds: 60.5, stoodStill: 59})
  expect(lines(frozen).join()).toContain('In the background: 60.5 s. It went on for 1.5 s and did 15 %, and stood still for 59.0 s')
})

it('sees that also when the work goes on a moment before the page hears that it’s in sight again', () => {
  expect(inBackground(run({progress: frozenAt(0.2), ended: 71_000, hidden: [{from: 3000, to: 63_500}]}))?.stoodStill).toBe(60.1)
})

it('counts only what was out of sight during the work, also if it ended there', () => {
  expect(inBackground(run({hidden: [{from: 0, to: 900}, {from: 12_000, to: 13_000}]}))).toBeNull()
  const behind = inBackground(run({hidden: [{from: 6000, to: 20_000}]}))
  expect(behind?.seconds).toBe(5)
  expect(behind?.done).toBeCloseTo(0.5)
})

it('doesn’t count what a failure in the background left undone', () => {
  const failed = run({progress: progress.slice(0, 41), ended: 5100, hidden: [{from: 4000, to: 9000}], failed: 'The codec is gone.'})
  expect(inBackground(failed)?.done).toBeCloseTo(0.1)
})

it('leaves a standstill in the background out of the speed', () => {
  const original = {bytes: 1e6, seconds: 20, container: 'MP4', video: {codec: 'avc1', width: 2, height: 2, turned: 0, pictures: 600, picturesPerSecond: 30, bitsPerSecond: 1e6, hdr: null}, sound: null}
  const text = lines(run({original, progress: frozenAt(0.2), ended: 71_000, hidden: [{from: 3000, to: 63_000}]})).join('\n')
  expect(text).toContain('Time: 10.0 s and a standstill of 60.0 s, 0.50 s for each second of video; speed at first 2.0×, at the end 2.0×')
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
