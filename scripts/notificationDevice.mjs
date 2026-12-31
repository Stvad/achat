// A device for the tests of public/sw.js that keeps the notifications it shows.
import {readFileSync} from 'node:fs'
import {vi} from 'vitest'
import {noDatabase} from './noDatabase.mjs'
import {clearReadNotifications} from '../src/features/messagePush.ts'

export const [GROUP, CHAT, SECRET] = ['!group:x', '!chat:x', '!secret:x']
export const ROOMS = {[GROUP]: {name: 'Dinner', encrypted: false}, [CHAT]: {name: 'Bob', person: '@bob:x', encrypted: true}, [SECRET]: {name: 'Plans', encrypted: true}}
/** achat's own picture, as part of the notification: the browser waits for one from the network before it shows anything. */
export const ICON = `data:image/png;base64,${readFileSync('public/icon-192.png', 'base64')}`
export const ME = '@me:x'
export const BOB = {id: '@bob:x', name: 'Bob'}

/** Runs the real files, except for what reads and gets keys. Without `isQuiet` a notification can’t change without being shown to everyone again,
 *  as in Safari and not in Chromium. `network` is how long a picture takes that a notification has the address of. */
export const device = ({isQuiet = true, fetchKey = async () => ({why: 'not there', ms: 0, isRenewed: false}), openMessage = async message => message, show = 'message', rooms = structuredClone(ROOMS), pictures = {}, windows = [], decryptMessage = async () => undefined, before = async () => {}, after = async () => {}, slowly = async () => {}, network = async () => {}, put, opensAddress} = {}) => {
  const kept = {'/rooms': rooms, '/me': {id: ME}, ...(show && {'/show': {show, opensAddress}}), ...Object.fromEntries(Object.entries(pictures).map(([id, icon]) => [`/picture/${encodeURIComponent(id)}`, {icon}]))}
  const storage = {match: async path => kept[path] && Response.json(kept[path]), put: put ?? (async (path, answer) => { kept[path] = await answer.json() })}
  const shown = new Map()
  const history = []
  const setAppBadge = vi.fn()
  let listeners, self, end
  /** Runs the service worker anew, as the browser does once it has ended it. The one before does and hears nothing any more. */
  const start = () => {
    end?.()
    let isOver = false
    end = () => { isOver = true }
    const whileRunning = does => async (...given) => {
      const answer = isOver ? undefined : await does(...given)
      return isOver ? new Promise(() => {}) : answer
    }
    listeners = {}
    const heard = listeners
    const caches = {has: async () => true, open: whileRunning(async () => ({match: whileRunning(storage.match), put: whileRunning(storage.put)}))}
    self = {
      ...(isQuiet && {Notification: class { get renotify() { return false } }}),
      location: {origin: 'https://achat.example'},
      addEventListener: (type, listener) => (heard[type] = listener), navigator: {setAppBadge, userAgent: 'Browser/1'}, clients: {matchAll: async () => windows.map(one => ({url: 'https://achat.example/', ...one}))},
      registration: {
        active: {postMessage: data => heard.message({data, waitUntil: () => {}})},
        showNotification: whileRunning(async (title, {body, icon, badge, tag, data, silent, renotify, actions, navigate}) => {
          if ([icon, badge].some(picture => picture && !picture.startsWith('data:'))) await network()
          await before(tag)
          if (isOver) return
          history.push({title, body, icon, silent, renotify, actions, data, navigate})
          const one = {tag, title, body, data, actions, close: () => shown.get(tag) === one && shown.delete(tag)}
          shown.set(tag, one)
          await after()
        }),
        getNotifications: whileRunning(async ({tag} = {}) => {
          const found = tag === undefined ? [...shown.values()] : [shown.get(tag)].filter(Boolean)
          await slowly(tag)
          return found
        }),
      },
    }
    const load = path => new Function('self', 'caches', 'indexedDB', 'importScripts', readFileSync(`public${path}`, 'utf8'))(self, caches, noDatabase, (...paths) => paths.forEach(load))
    load('/sw.js')
    Object.assign(self, {decryptMessage, fetchKey, openMessage})
  }
  start()
  let sent = 0
  /** As a browser does: the next one only once this one is over. Resolves to when each notification was there, in milliseconds. */
  const pushInSeries = async (all, ms) => {
    const [from, times] = [Date.now(), []]
    void all.reduce((before, one) => before.then(async () => {
      let over
      listeners.push({data: {json: () => ({type: 'message', roomId: GROUP, threadId: null, eventId: `$${sent++}`, unread: 1, sender: BOB, ...one})}, waitUntil: promise => (over = promise)})
      const count = history.length
      while (history.length === count) await new Promise(resolve => setTimeout(resolve, 10))
      times.push(Math.floor((Date.now() - from) / 100) * 100)
      await over
    }), Promise.resolve())
    await vi.advanceTimersByTimeAsync(ms)
    return times
  }
  const push = async (over, wait = 0) => {
    let done
    const event = {type: 'message', roomId: GROUP, threadId: null, eventId: `$${sent++}`, unread: 1, sender: BOB, ...over}
    listeners.push({data: {json: () => event}, waitUntil: promise => (done = promise)})
    done.catch(() => {}) // the test hears of it from what's returned
    await vi.advanceTimersByTimeAsync(wait)
    return done
  }
  /** What it shows about the room itself or one of its threads. */
  const now = (roomId, threadId = null) => {
    const found = [...shown.values()].find(({data}) => data.roomId === roomId && (data.threadId ?? null) === threadId)
    return found && [found.title, found.body]
  }
  /** What the app does once it knows what is unread. */
  const read = async (rooms, before) => {
    vi.stubGlobal('navigator', {serviceWorker: {getRegistration: async () => self.registration}})
    await clearReadNotifications(rooms, before)
  }
  /** Which also takes down what's there (`showInNotifications` in src/features/messagePush.ts). */
  const choose = what => {
    kept['/show'] = {show: what}
    shown.clear()
  }
  const signOut = () => {
    for (const path of Object.keys(kept)) delete kept[path]
    shown.clear()
  }
  /** The browser's storage fails for this one. */
  const breakAt = path => void Object.defineProperty(kept, path, {configurable: true, get: () => { throw new Error('The browser gave up.') }})
  /** Something that the app does. */
  const act = async does => {
    vi.stubGlobal('navigator', {serviceWorker: {getRegistration: async () => self.registration}})
    await does()
  }
  /** What the app does once it has heard of messages, or of what was read: how many are unread in the room itself and in threads. */
  const tell = async (roomId, heard, room, {threads = {}, isSure = false} = {}) => {
    rooms[roomId].counts = {
      all: {left: Object.values(threads).reduce((sum, {left}) => sum + left, room), heard: [...Object.values(threads).flatMap(({heard}) => heard), ...heard]},
      room: {left: room, heard}, threads,
    }
    let done
    listeners.message({data: {countAgain: {isSure}}, waitUntil: promise => (done = promise)})
    await vi.advanceTimersByTimeAsync(0)
    return done
  }
  return {get self() { return self }, start, push, pushInSeries, kept, shown, history, now, choose, read, tell, act, signOut, breakAt, setAppBadge}
}
