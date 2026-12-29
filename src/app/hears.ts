// Tells the service worker that this page still hears, though nobody looks at it (public/sw/hears.js), and what it would cost to let go of its engine.
import type {Engine} from '@/engine/engine'
import {mayInterrupt} from './stayOpen'

/** As in public/sw/hears.js, which goes by the lock: this page knows the question. */
const HEARS = 'achat-hears'

/** All in milliseconds. */
export interface Heard {
  /** For how long nobody has looked. Missing if somebody does. */
  hidden?: number
  /** For how long the browser has kept the page from doing anything. Missing if it hasn't said that it does. */
  frozen?: number
  /** Whether that would cut something off. */
  isBusy: boolean
  /** From the engine's start until it had what's new. Missing if it hasn't, or if nobody looked at achat all that time: then a phone lets it wait. */
  started?: number
}

/** Until what it returns is called. */
export const hearWhileAsleep = (engine: Pick<Engine, 'onRoomsAnswered'>): (() => void) => {
  const {promise: isOver, resolve: end} = Promise.withResolvers<void>()
  const listening = new AbortController()
  const {signal} = listening
  const from = Date.now()
  const isHidden = () => document.visibilityState !== 'visible'
  let [hidden, frozen, started, wasHidden]: [number | undefined, number | undefined, number | undefined, boolean] = [isHidden() ? from : undefined, undefined, undefined, isHidden()]
  document.addEventListener('visibilitychange', () => {
    hidden = isHidden() ? Date.now() : undefined
    wasHidden ||= isHidden()
  }, {signal})
  document.addEventListener('freeze', () => { frozen = Date.now() }, {signal})
  document.addEventListener('resume', () => { frozen = undefined }, {signal})
  const stopTiming = engine.onRoomsAnswered(answered => {
    if (answered && !wasHidden) started ??= Date.now() - from
  })

  const channel = new BroadcastChannel(HEARS)
  channel.onmessage = ({data: {asks}}: MessageEvent<{asks?: string}>) => {
    if (!asks) return // another page's answer
    const now = Date.now()
    const heard: Heard = {isBusy: !mayInterrupt(), ...(hidden && {hidden: now - hidden}), ...(frozen && {frozen: now - frozen}), ...(started !== undefined && {started})}
    channel.postMessage({answers: asks, ...heard})
  }
  void navigator.locks?.request(HEARS, {mode: 'shared'}, () => isOver).catch(() => {}) // then nobody asks
  return () => {
    end()
    listening.abort()
    stopTiming()
    channel.close()
  }
}
