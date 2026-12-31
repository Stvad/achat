// Holds requests and answers back by chance, as a slow network does, so that a test which relies on two things coming in one order
// fails often and not once in thousands of runs (#808). The same seed gives the same delays, as far as a scenario asks for the
// same things in the same order.
import {AsyncLocalStorage} from 'node:async_hooks'
import {createHash} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
import {isAskedAgain} from './timeline.mjs'

const current = new AsyncLocalStorage()

/** Most come at once, or it would only be a slow network that keeps the order. The parts add up to 1. */
const DELAYS = [{part: 0.55, from: 0, to: 0}, {part: 0.3, from: 0, to: 150}, {part: 0.12, from: 150, to: 1000}, {part: 0.03, from: 1000, to: 3000}]

/** Two numbers from 0 to 1, always the same for the same words. */
const chances = words => {
  const bytes = createHash('sha256').update(words).digest()
  return [bytes.readUInt32BE(0) / 2 ** 32, bytes.readUInt32BE(4) / 2 ** 32]
}

export const delayFor = words => {
  let [which, where] = chances(words)
  for (const {part, from, to} of DELAYS) {
    if (which < part) return Math.round(from + where * (to - from))
    which -= part
  }
  return 0
}

/** Ids are others in each run. */
const kindOf = (method, url) => `${method} ${new URL(url, 'http://x').pathname.split('/').filter(part => /^[a-z_.\d]{1,40}$/.test(decodeURIComponent(part)) && !/\d{3}/.test(part)).join('/')}`

/** Holds back what `work` asks for. `note` hears of it. */
export const withLateness = (seed, note, work) => {
  const counts = new Map()
  return current.run(async (who, when, method, url) => {
    if (method === 'OPTIONS') return
    const words = `${who} ${when} ${kindOf(method, url)}`
    const nth = counts.get(words) ?? 0
    counts.set(words, nth + 1)
    const ms = delayFor(`${seed} ${words} ${nth}`)
    if (!ms) return
    note(who, `${when} held back for ${ms} ms: ${kindOf(method, url)}`)
    await sleep(ms)
  }, work)
}

/** For the scenario that this is called from: waits before a request goes on, and before its answer does. Nothing waits outside of `withLateness`. */
export const lateHere = () => current.getStore() ?? (() => {})

/** The same for what a client sends by itself. Not for what a test asks over and over: how often would change all delays after it. */
export const lateRequests = (late, who, send) => async (url, options) => {
  if (isAskedAgain()) return send(url, options)
  const method = options?.method ?? 'GET'
  await late(who, 'request', method, url)
  const answer = await send(url, options)
  await late(who, 'answer', method, url)
  return answer
}
