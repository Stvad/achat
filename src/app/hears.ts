// Tells the service worker that this page still hears, though nobody looks at it (public/sw/hears.js), and what it would cost to let go of its engine.
import type {Engine} from '@/engine/engine'
import {mayInterrupt} from './stayOpen'

/** As in public/sw/hears.js, which goes by the lock: this page knows the question. */
const HEARS = 'achat-hears'

/** All in milliseconds. */
interface Heard {
  /** For how long nobody has looked. Missing if somebody does. */
  hidden?: number
  /** For how long the browser has kept the page from doing anything. Missing if it hasn't said that it does. */
  frozen?: number
  /** Whether that would cut something off. */
  isBusy: boolean
  /** From the engine's start until it had what's new. Missing if something else took part of that time. */
  started?: number
}

const isHidden = () => document.visibilityState !== 'visible'
/** Of the page, whatever becomes of its engine. */
const since: {hidden?: number; frozen?: number} = {hidden: isHidden() ? Date.now() : undefined}
document.addEventListener('visibilitychange', () => { since.hidden = isHidden() ? Date.now() : undefined })
document.addEventListener('freeze', () => { since.frozen = Date.now() })
document.addEventListener('resume', () => { since.frozen = undefined })

/** Until `stop`. `startsLate` says that the start waits for something else, such as for somebody to sign in. */
export const hearWhileAsleep = (engine: Pick<Engine, 'onRoomsAnswered'>): {stop: () => void; startsLate: () => void} => {
  const {promise: isOver, resolve: end} = Promise.withResolvers<void>()
  const watching = new AbortController()
  const from = Date.now()
  let started: number | undefined
  let isTimed = !isHidden()
  const startsLate = () => { isTimed = false }
  document.addEventListener('visibilitychange', startsLate, {signal: watching.signal}) // a phone lets it wait in the background
  const stopTiming = engine.onRoomsAnswered(answered => {
    if (answered && isTimed) started ??= Date.now() - from
    startsLate() // or there was no connection at first
  })

  const channel = new BroadcastChannel(HEARS)
  channel.onmessage = ({data: {asks}}: MessageEvent<{asks?: string}>) => {
    if (!asks) return // another page's answer
    const now = Date.now()
    const heard: Heard = {isBusy: !mayInterrupt(), ...(since.hidden && {hidden: now - since.hidden}), ...(since.frozen && {frozen: now - since.frozen}), ...(started !== undefined && {started})}
    channel.postMessage({answers: asks, ...heard})
  }
  void navigator.locks?.request(HEARS, {mode: 'shared'}, () => isOver).catch(() => {}) // then nobody asks
  return {startsLate, stop: () => {
    end()
    watching.abort()
    stopTiming()
    channel.close()
  }}
}
