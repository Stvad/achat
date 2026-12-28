// A browser for the tests of public/sw/tap.js, as strict and as unreliable as the real ones are.
import {readFileSync} from 'node:fs'
import {vi} from 'vitest'

const refused = () => Promise.reject(new DOMException('Not allowed', 'InvalidAccessError'))
const never = () => new Promise(() => {})
const later = (ms, then) => new Promise(resolve => setTimeout(() => resolve(then?.()), ms))

/** Each window has `visibilityState`, `url` and what `focus` does there: `works`, `lies` (says so, and nothing comes up), `hangs` (and
 *  nothing comes up) or `gone`. `opens` is the same for a new window, and `silently` that one comes up and the promise stays open, as in
 *  Chrome with an installed app. With `isStrict`, a tap allows one call, as in Chrome, and otherwise any number. */
export const tapDevice = ({windows = [], opens = 'works', isStrict = true, looks = 0, takes = 100, kept = new Map(), agent = 'Browser/1', opensCache = true} = {}) => {
  const [listeners, opened, told, focused] = [{}, [], [], []]
  let permits = 0
  const allowed = () => {
    if (permits <= 0) return false
    if (isStrict) permits--
    return true
  }
  const there = windows.map(one => ({url: 'https://achat.example/', frameType: 'top-level', visibilityState: 'hidden', focus: 'works', ...one}))
  const show = one => {
    there.forEach(other => { other.visibilityState = 'hidden' })
    one.visibilityState = 'visible'
  }
  const clientOf = one => ({
    url: one.url, frameType: one.frameType, visibilityState: one.visibilityState, focused: one.visibilityState === 'visible',
    postMessage: message => told.push({window: there.indexOf(one), message}),
    focus: () => {
      if (!allowed()) return refused()
      focused.push(there.indexOf(one))
      if (one.focus === 'hangs') return never()
      if (one.focus === 'gone') return Promise.reject(new TypeError('The client was not found.'))
      if (one.focus === 'works') void later(takes, () => show(one))
      return Promise.resolve(clientOf(one))
    },
  })
  const self = {
    addEventListener: (type, listener) => (listeners[type] = listener), navigator: {userAgent: agent}, location: {origin: 'https://achat.example'},
    clients: {
      matchAll: async () => {
        if (looks === Infinity) return never()
        if (looks) await later(looks)
        return there.map(clientOf)
      },
      openWindow: address => {
        if (!allowed()) return refused()
        opened.push(address)
        if (opens === 'works' || opens === 'silently') {
          const one = {url: `https://achat.example${address}`, frameType: 'top-level', visibilityState: 'hidden', focus: 'works'}
          const up = later(takes, () => { there.push(one); show(one) })
          return opens === 'silently' ? never() : up.then(() => clientOf(one))
        }
        return opens === 'hangs' ? never() : Promise.resolve(null)
      },
    },
  }
  const cache = {match: async path => kept.has(path) ? new Response(kept.get(path)) : undefined, put: async (path, answer) => void kept.set(path, await answer.text())}
  const load = path => new Function('self', 'caches', 'importScripts', readFileSync(`public${path}`, 'utf8'))(self, {open: async () => { if (!opensCache) throw new Error('no storage'); return cache }}, (...paths) => paths.forEach(load))
  load('/sw.js')
  /** Resolves with whether the notification is gone, once all that the tap started is over. */
  const tap = async ({data = {roomId: '!a:x'}, action = '', wait = 20_000} = {}) => {
    const close = vi.fn()
    let done
    permits++
    listeners.notificationclick({action, notification: {close, data}, waitUntil: promise => (done = promise)})
    await vi.advanceTimersByTimeAsync(wait)
    if (wait >= 20_000) {
      await done
      permits = 0
    }
    return close.mock.calls.length > 0
  }
  return {slowDown: ms => { looks = ms }, tap, there, opened, told, focused, kept, notes: () => JSON.parse(kept.get('/taps') ?? '[]'), isUp: () => there.some(({visibilityState}) => visibilityState === 'visible')}
}
