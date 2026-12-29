import {LIMIT, type Plan, type Step} from './plan'
import type {Described, Way} from './shrink'
import type {Place} from './worker'

/** `at` in milliseconds, `done` from 0 to 1. */
export interface Progress {at: number, done: number}
export interface Hidden {from: number, to: number}

export interface Run {
  step: Step
  way: Way
  original: Described | null
  originalPlace: Place | null
  started: number | null
  progress: Progress[]
  hidden: Hidden[]
  ended: number | null
  plan: Plan | null
  soundCopied: boolean
  result: Described | null
  resultPlace: Place | null
  hardware: boolean | null
  /** The most that the browser said, in bytes. */
  memory: number | null
  screenKeptOn: boolean
  /** Why there's no result. */
  failed: string | null
}

export const newRun = (step: Step, way: Way): Run => ({
  step, way, original: null, originalPlace: null, started: null, progress: [], hidden: [], ended: null, plan: null, soundCopied: false,
  result: null, resultPlace: null, hardware: null, memory: null, screenKeptOn: false, failed: null,
})

export const doneAt = (progress: Progress[], at: number): number => progress.reduce((done, each) => (each.at <= at ? Math.max(done, each.done) : done), 0)

/** Seconds of video for each second of work while `done` went from `from` to `to`, or null if that's too little to say. */
export const speedBetween = (progress: Progress[], seconds: number, from: number, to: number): number | null => {
  const within = progress.filter(({done}) => done >= from && done <= to)
  const [first, last] = [within[0], within.at(-1)]
  return first && last && last.at - first.at >= 200 ? (last.done - first.done) * seconds / ((last.at - first.at) / 1000) : null
}

/** As long without a sign of work is a standstill. */
const STILL = 3000

/** When the page was out of sight during the work. */
const behindDuring = ({progress, hidden, started, ended}: Run): Hidden[] => {
  if (started === null) return []
  const until = ended ?? progress.at(-1)?.at ?? started
  return hidden.map(({from, to}) => ({from: Math.max(from, started), to: Math.min(to, until)})).filter(({from, to}) => to > from)
}

/** When it stood still there. The work can go on a moment before the page hears that it's in sight again, so what counts is
 *  each gap, not when the last sign came. */
const standstills = (run: Run): Hidden[] => behindDuring(run).flatMap(({from, to}) => {
  const signs = [from, ...run.progress.map(({at}) => at).filter(at => at > from && at < to), to]
  return signs.slice(1).map((sign, i) => ({from: signs[i], to: sign})).filter(gap => gap.to - gap.from > STILL)
})

const secondsOf = (times: Hidden[]) => times.reduce((sum, {from, to}) => sum + (to - from) / 1000, 0)

export type Behind = {seconds: number, done: number, stoodStill: number}
/** How long the page was out of sight during the work, how much of it was done in that time, and how long nothing happened. */
export const inBackground = (run: Run): Behind | null => {
  const during = behindDuring(run)
  const doneBy = (at: number) => (at === run.ended && !run.failed ? 1 : doneAt(run.progress, at))
  return during.length ? {
    seconds: secondsOf(during),
    done: during.reduce((sum, {from, to}) => sum + doneBy(to) - doneAt(run.progress, from), 0),
    stoodStill: secondsOf(standstills(run)),
  } : null
}

export const megabytes = (bytes: number) => `${(bytes / 1e6).toFixed(bytes < 1e8 ? 1 : 0)} MB`
const megabits = (bits: number) => `${(bits / 1e6).toFixed(1)} Mbit/s`
const seconds = (s: number) => `${s.toFixed(s < 100 ? 1 : 0)} s`

export const describeLine = ({bytes, seconds: long, container, video, sound}: Described): string => [
  megabytes(bytes), seconds(long), `${video.width}×${video.height}`, `${video.picturesPerSecond.toFixed(1)} pictures/s (${video.pictures})`,
  `${container} ${video.codec}`, megabits(video.bitsPerSecond), video.hdr ? `HDR ${video.hdr}` : 'no HDR', video.turned ? `turned ${video.turned}°` : 'not turned',
  sound ? `sound ${sound.codec} ${sound.channels} ch ${Math.round(sound.bitsPerSecond / 1000)} kbit/s` : 'no sound',
].join(', ')

export const behindWords = ({seconds: long, done, stoodStill}: Behind): string => {
  if (long - stoodStill < 0.1) return 'It stood still'
  return `It went on for ${seconds(long - stoodStill)} and did ${Math.round(done * 100)} %${stoodStill ? `, and stood still for ${seconds(stoodStill)}` : ''}`
}

const speed = (value: number | null) => (value === null ? '?' : `${value.toFixed(1)}×`)

export const lines = (run: Run): string[] => {
  const {original, result, plan, started, ended, progress} = run
  const all = [`Setting: ${run.step.name} (${run.step.short}p, ${megabits(run.step.bitsPerSecond)}), ${run.way === 'encoder' ? 'quick' : 'careful'} way`]
  if (original) all.push(`Original: ${describeLine(original)}, place: ${run.originalPlace}`)
  if (plan) all.push(`Asked for: ${plan.width}×${plan.height}, ${megabits(plan.bitsPerSecond)}${plan.picturesPerSecond ? `, ${plan.picturesPerSecond} pictures/s` : ''}`)
  if (result && original) {
    all.push(`Result: ${describeLine(result)}${result.sound ? run.soundCopied ? ' (as it was)' : ' (made anew)' : ''}, place: ${run.resultPlace}`)
    all.push(`Size: ${megabytes(original.bytes)} → ${megabytes(result.bytes)} (${Math.round(result.bytes / original.bytes * 100)} %), ${result.bytes <= LIMIT ? 'fits' : 'does NOT fit'} the server’s 100 MiB`)
  }
  if (original && started !== null && ended !== null) {
    const still = standstills(run)
    const took = (ended - started) / 1000 - secondsOf(still)
    // As if there had been no standstill.
    const work = progress.map(({at, done}) => ({done, at: at - 1000 * secondsOf(still.filter(({to}) => to <= at))}))
    all.push(`Time: ${seconds(took)}${still.length ? ` and a standstill of ${seconds(secondsOf(still))}` : ''}${run.failed ? '' : `, ${(took / original.seconds).toFixed(2)} s for each second of video`}; speed at first ${speed(speedBetween(work, original.seconds, 0, 0.25))}, at the end ${speed(speedBetween(work, original.seconds, 0.75, 1))}`)
  }
  const behind = inBackground(run)
  if (ended !== null) all.push(`In the background: ${behind ? `${seconds(behind.seconds)}. ${behindWords(behind)}` : 'not tried'}`)
  if (!run.failed) all.push(`Says it has a chip for writing this (not that it was used): ${run.hardware === null ? 'not told' : run.hardware ? 'yes' : 'no'}; memory at most: ${run.memory === null ? 'not told' : `${megabytes(run.memory)}, without pictures in work`}; screen kept on: ${run.screenKeptOn ? 'yes' : 'no'}`)
  if (run.failed) all.push(`FAILED at ${Math.round(doneAt(progress, Infinity) * 100)} %: ${run.failed}`)
  return all
}
