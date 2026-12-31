// A browser for the tests of public/sw/tap.js, as strict and as unreliable as the real ones are.
import {readFileSync} from 'node:fs'
import {vi} from 'vitest'
import {noDatabase} from './noDatabase.mjs'

const refused = () => Promise.reject(new DOMException('Not allowed', 'InvalidAccessError'))
const never = () => new Promise(() => {})
/** As a browser's, but with the time that the tests have. */
class Channel {
  constructor() {
    this.port1 = {}
    this.port2 = {postMessage: data => void Promise.resolve().then(() => this.port1.onmessage?.({data}))}
  }
}
const later = (ms, then) => new Promise(resolve => setTimeout(() => resolve(then?.()), ms))

/** How long a new page needs before it can hear anything. */
const STARTS_MS = 400

/** Each window has `visibilityState`, `url`, `page` and what `focus` does there: `works`, `lies` (says so, and nothing comes up),
 *  `pretends` (nothing comes up, but it counts as visible from then on, as in Chrome on Android), `hangs` (and nothing comes up) or `gone`. `opens` is the same for a new window, and `silently` that one comes up and the promise stays open, as in
 *  Chrome with an installed app. With `reuses`, that one is the window that's there, if there is one, as Chrome 113 did on Android 14, and with `early` the promise comes before the window. With `isStrict`, a tap allows one call, as in Chrome, and otherwise any number.
 *  `page` says how the page in it answers the question whether it's on the screen: `answers` at once, `old` not at all because it's from
 *  before that question, or `sleeps`, and answers only `wakes` milliseconds after it came to the screen. `room` is the one it shows. It
 *  loses the next `loses` messages that lead to another, one that `stays` never goes to any, and
 *  one that `isLeft` can't show it.
 *  A tap's permission lasts only for so long: 10 seconds in Chrome, 2 in Safari, 5 in Firefox on Android and 1 elsewhere. */
export const tapDevice = ({windows = [], opens = 'works', isStrict = true, allowsFor = isStrict ? 10_000 : 2000, looks = 0, takes = 100, kept = new Map([['/show', '{}']]), agent = 'Browser/1', opensCache = true, hangs = false, locksHang = false} = {}) => {
  const [listeners, opened, told, focused] = [{}, [], [], []]
  /** Until when each tap allows something. */
  let permits = []
  const allowed = () => {
    permits = permits.filter(end => Date.now() < end)
    if (!permits.length) return false
    if (isStrict) permits.shift()
    return true
  }
  const isSeen = one => one.visibilityState === 'visible' && !one.pretends
  /** For each window, who waits until it's on the screen, or shows a room. The tests change it by hand, too. */
  const waiting = new Map()
  const windowOf = one => {
    const mine = new Proxy(one, {set: (_, key, value) => {
      one[key] = value
      waiting.set(mine, waiting.get(mine).filter(({is, go}) => !is(one) || go()))
      return true
    }})
    waiting.set(mine, [])
    return mine
  }
  const until = (one, is) => new Promise(resolve => {
    if (is(one)) resolve()
    else waiting.get(one).push({is, go: () => void resolve()})
  })
  const untilSeen = one => until(one, isSeen)
  let count = 0
  const there = windows.map(one => windowOf({number: ++count, url: 'https://achat.example/', frameType: 'top-level', visibilityState: 'hidden', focus: 'works', page: 'answers', wakes: 300, readyAt: 0, ...one}))
  const show = one => {
    there.forEach(other => { other.visibilityState = 'hidden' })
    Object.assign(one, {visibilityState: 'visible', pretends: false})
  }
  const isReady = one => one.page !== 'old' && Date.now() >= one.readyAt
  /** What the page does with the question (src/app/onScreen.ts). */
  const goTo = (one, room) => { if (!one.stays) one.room = room }
  const answer = async (one, port2, {to, mayGo}) => {
    const {newest, number} = one
    const port = {postMessage: said => { if (one.number === number) port2.postMessage(said) }} // nobody hears from a page that's gone
    if (one.page === 'old') return
    if (!isReady(one)) await later(one.readyAt - Date.now())
    if (one.page === 'sleeps') {
      await untilSeen(one)
      await later(one.wakes)
    }
    port.postMessage('heard')
    await untilSeen(one)
    port.postMessage('drawn')
    if (to && one.room !== to.openRoom) {
      port.postMessage('elsewhere')
      if (mayGo && newest === one.newest && number === one.number) goTo(one, to.openRoom)
    }
    if (to) await until(one, ({room}) => room === to.openRoom)
    port.postMessage('onWay')
    if (one.isLeft) return
    port.postMessage('there')
  }
  const clientOf = one => ({
    url: one.url, frameType: one.frameType, visibilityState: one.visibilityState, focused: one.visibilityState === 'visible',
    postMessage: (message, [port] = []) => {
      if (port) return void answer(one, port, message)
      told.push({window: there.indexOf(one), message})
      if (one.loses) return void one.loses--
      one.newest = message
      goTo(one, message.openRoom)
    },
    id: one.number,
    focus: () => {
      if (!allowed()) return refused()
      focused.push(there.indexOf(one))
      if (one.focus === 'hangs') return never()
      if (one.focus === 'gone') return Promise.reject(new TypeError('The client was not found.'))
      if (one.focus === 'pretends' && !isSeen(one)) Object.assign(one, {visibilityState: 'visible', pretends: true})
      if (one.focus === 'works') void later(takes, () => show(one))
      return Promise.resolve(clientOf(one))
    },
  })
  const self = {
    addEventListener: (type, listener) => (listeners[type] = listener), navigator: {userAgent: agent, locks: {query: async () => locksHang ? never() : ({held: [{name: 'achat-client'}, ...there.filter(one => isReady(one) && one.frameType === 'top-level' && new URL(one.url).pathname === '/')
      .map(() => ({name: 'achat-tells-if-seen'}))]})}}, location: {origin: 'https://achat.example'},
    clients: {
      matchAll: async () => {
        if (looks === Infinity) return never()
        if (looks) await later(looks)
        return there.map(clientOf)
      },
      openWindow: address => {
        if (!allowed()) return refused()
        opened.push(address)
        if (['works', 'silently', 'reuses', 'early'].includes(opens)) {
          const one = (opens === 'reuses' && there.find(({url}) => new URL(url).pathname === '/')) || windowOf({number: ++count, url: `https://achat.example${address}`, frameType: 'top-level', visibilityState: 'hidden', focus: 'works', page: 'answers', readyAt: Date.now() + takes + STARTS_MS})
          const up = later(takes, () => { goTo(one, decodeURIComponent(/^\/#\/room\/([^/]+)/.exec(address)?.[1] ?? '') || undefined); if (!there.includes(one)) there.push(one); show(one) })
          return opens === 'early' ? Promise.resolve(clientOf(one)) : opens !== 'works' ? never() : up.then(() => clientOf(one))
        }
        return opens === 'hangs' ? never() : Promise.resolve(null)
      },
    },
  }
  const cache = {match: async path => kept.has(path) ? new Response(kept.get(path)) : undefined, put: async (path, answer) => (hangs ? never() : void kept.set(path, await answer.text()))}
  const load = path => new Function('self', 'indexedDB', 'caches', 'importScripts', 'MessageChannel', readFileSync(`public${path}`, 'utf8'))(self, noDatabase, {has: async () => true, open: async () => { if (!opensCache) throw new Error('no storage'); return cache }}, (...paths) => paths.forEach(load), Channel)
  load('/sw.js')
  /** Resolves with whether the notification is gone, once all that the tap started is over. */
  const tap = async ({data = {roomId: '!a:x'}, action = '', wait = 20_000} = {}) => {
    const close = vi.fn()
    let done
    permits.push(Date.now() + allowsFor)
    listeners.notificationclick({action, notification: {close, data}, waitUntil: promise => (done = promise)})
    await vi.advanceTimersByTimeAsync(wait)
    if (wait >= 20_000) { // the others may still go on
      // Usually it's over by now. The slowest takes longer: it waits for the tap before it, tries both ways, and then for the conversation.
      let isOver = false
      const over = Promise.resolve(done).finally(() => { isOver = true })
      over.catch(() => {}) // looked at below
      for (let more = 0; !isOver && more < 20; more++) await vi.advanceTimersByTimeAsync(1000)
      if (!isOver) throw new Error('The tap never ends')
      await over
      permits = []
    }
    return close.mock.calls.length > 0
  }
  /** The browser loads a window again where it was, as another client. */
  const reload = (at, room) => void Object.assign(there[at], {room, readyAt: Date.now() + STARTS_MS, number: ++count})
  return {reload, slowDown: ms => { looks = ms }, tap, there, opened, told, focused, kept, notes: () => JSON.parse(kept.get('/taps') ?? '[]'), isUp: () => there.some(isSeen)}
}
