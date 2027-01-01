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

/** As a browser's, but with the time that the tests have. */
class Channel {
  port1 = {close() {}}
  port2 = {postMessage: data => queueMicrotask(() => this.port1.onmessage?.({data}))}
}
/** What a page says when it's asked whether it's on the screen (src/app/taps.ts). One that only `pretends` counts as visible for the browser, but
 *  isn't there, as in Chrome on Android, one that's `left` is there without anybody in front of it, one that's `old` doesn't know the question, one that
 *  `cantSayWhere` is from before pages were asked for what's `open`, one knows in which thread a message is by `threadOf`, and one that's busy answers only after so many milliseconds. */
const answer = async ({visibilityState, pretends, isLeft, isOld, cantSayWhere, open = [{roomId: GROUP, threadId: null}], busyFor = 0, threadOf = () => undefined}, {mayGo, saysOpen, whereIs}, port) => {
  if (isOld) return
  if (mayGo) throw new Error('This would take the place of a tap')
  if (busyFor) await new Promise(resolve => setTimeout(resolve, busyFor))
  if (whereIs) {
    const thread = threadOf(whereIs.eventId)
    if (thread !== undefined) port.postMessage({thread})
    return
  }
  port.postMessage('heard')
  if (visibilityState !== 'visible' || pretends) return
  if (isLeft) port.postMessage('nobody')
  else if (saysOpen && !cantSayWhere) port.postMessage({open})
  port.postMessage('drawn')
}

/** What Android 16 makes of a notification's text once that's opened up, as read in its source (`NotificationBigTextNormalizer.java`). */
export const onAndroid = body => body.split(/[\n\v\f\r\u0085\u2028\u2029]/)
  .map(line => line.replace(/\u034F|[\u200B-\u200D\uFEFF\u2060-\u2065\u206A-\u206F\uFFF9-\uFFFB]/g, '').replace(/[\t\p{Z}]+/gu, ' ').replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '')) // eslint-disable-line no-control-regex
  .filter(Boolean)

/** Runs the real files, except for what reads and gets keys. Without `isQuiet` a notification can’t change without being shown to everyone again,
 *  as in Safari and not in Chromium. `network` is how long a picture takes that a notification has the address of. `android` is for Chrome there, as read in
 *  the source of version 159: `shown` is what it has noted and gives to the page, and `screen` is what somebody sees. `check` and `pass` are how long
 *  each notification is on its way to the screen after `showNotification` has answered. `computer` is for Chromium there, as read in the source of version 162:
 *  `display` is how long one takes from being noted to the screen, before `showNotification` answers, and whoever lists them meanwhile deletes what's noted.
 *  Firefox has `isQuiet` without `isChromium`.
 *  `keepsOrder` if one that takes long to show holds up the next, as Chrome's database does. Only its pictures can let another one overtake it.
 *  The storage answers only `wakesAfter` so many milliseconds. `isSafari` keeps several with the same tag, and takes a moment to close one (WebKit's `WebPushDaemon.mm`, and its bug 258922). It lists them as the
 *  system does, in an order that nobody promises: `listed` changes it. */
export const device = ({indexedDB = noDatabase, keepsOrder = false, isSafari = false, listed = all => all, isQuiet = !isSafari, isChromium = isQuiet, android = null, computer = null, platform = android ? 'Android' : 'macOS', fetchKey = async () => ({why: 'not there', ms: 0, isRenewed: false}), openMessage = async message => message, show = 'message', rooms = structuredClone(ROOMS), pictures = {}, windows = [], decryptMessage = async () => undefined, before = async () => {}, after = async () => {}, slowly = async () => {}, network = async () => {}, put, wakesAfter = 0, opensAddress} = {}) => {
  const kept = {'/rooms': rooms, '/me': {id: ME}, ...(show && {'/show': {show, opensAddress}}), ...Object.fromEntries(Object.entries(pictures).map(([id, icon]) => [`/picture/${encodeURIComponent(id)}`, {icon}]))}
  const storage = {match: async path => kept[path] && Response.json(kept[path]), put: put ?? (async (path, answer) => { kept[path] = await answer.json() })}
  const shown = new Map()
  const history = []
  const screen = android || computer ? new Map() : shown
  /** Those that Chrome can take off the screen: the ones that it has shown or that were tapped since it was started. */
  const known = new Set()
  let [run, arriving, showing] = [0, Promise.resolve(), Promise.resolve()]
  /** All are on their way at once, but none overtakes another. */
  const arrive = one => {
    const [mine, before] = [run, arriving]
    const checked = android.check()
    const passed = checked.then(android.pass)
    arriving = (async () => {
      await Promise.all([before, checked])
      if (mine === run) known.add(one.tag)
      await passed
      if (mine === run) screen.set(one.tag, one)
    })()
  }
  let displaying = Promise.resolve()
  /** None overtakes another here either. */
  const display = one => (displaying = Promise.all([displaying, computer.display()]).then(() => void screen.set(one.tag, one)))
  /** By its tag, also if another one has taken its place. */
  const closeOnAndroid = tag => {
    shown.delete(tag)
    if (known.delete(tag)) screen.delete(tag)
  }
  const setAppBadge = vi.fn()
  let listeners, self, end
  /** What the service worker told the browser to wait for. Without any of that, the browser can end it. */
  const awaited = new Set()
  const keepAwake = work => {
    awaited.add(work)
    void Promise.allSettled([work]).then(() => awaited.delete(work))
  }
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
    const awake = wakesAfter && new Promise(resolve => setTimeout(resolve, wakesAfter))
    const caches = {has: async () => { await awake; return true }, open: whileRunning(async () => ({match: whileRunning(storage.match), put: whileRunning(storage.put)}))}
    self = {
      ...(isQuiet && {Notification: class { get renotify() { return false } }}),
      location: {origin: 'https://achat.example'},
      addEventListener: (type, listener) => (heard[type] = listener), navigator: {setAppBadge, userAgent: 'Browser/1', locks: {query: async () => ({held: windows.filter(({isOld}) => !isOld).map(() => ({name: 'achat-tells-if-seen'}))})}, ...(isChromium && {userAgentData: {platform}})}, clients: {matchAll: async () => windows.map(one => ({url: 'https://achat.example/', postMessage: (data, [port] = []) => void (port ? answer(one, data, port) : one.told?.push(data)), ...one}))},
      registration: {
        active: {postMessage: (data, ports = []) => heard.message({data, ports, waitUntil: keepAwake})},
        showNotification: whileRunning(async (title, {body, icon, badge, tag, data, silent, renotify, actions, navigate}) => {
          if ([icon, badge].some(picture => picture && !picture.startsWith('data:'))) await network()
          const [earlier, mine] = [showing, before(tag)]
          showing = Promise.allSettled([earlier, mine])
          await (keepsOrder ? showing : mine)
          if (isOver) return
          history.push({title, body, icon, silent, renotify, actions, data, navigate})
          const key = isSafari ? `${tag} ${history.length}` : tag
          const close = () => shown.get(key) === one && shown.delete(key)
          const one = {tag, title, body, data, actions, close: () => (android ? closeOnAndroid(tag) : computer ? dismiss(tag) : isSafari ? void setTimeout(close, 20) : close())}
          shown.set(key, one)
          if (android) arrive(one)
          if (computer) await display(one)
          await after()
        }),
        getNotifications: whileRunning(async ({tag} = {}) => {
          // What isn't on the screen counts as left behind, whichever tag was asked for (`platform_notification_context_impl.cc`).
          if (computer) for (const tag of shown.keys()) if (!screen.has(tag)) shown.delete(tag)
          const found = listed([...shown.values()].filter(one => tag === undefined || one.tag === tag))
          await slowly(tag)
          return found
        }),
      },
    }
    const load = path => new Function('self', 'caches', 'indexedDB', 'MessageChannel', 'importScripts', readFileSync(`public${path}`, 'utf8'))(self, caches, indexedDB, Channel, (...paths) => paths.forEach(load))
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
  const asPage = () => {
    vi.stubGlobal('navigator', {serviceWorker: {getRegistration: async () => self.registration}})
    vi.stubGlobal('MessageChannel', Channel)
  }
  /** What the app does once it knows what is unread. */
  const read = async (rooms, before, areRead = async () => true) => {
    asPage()
    return clearReadNotifications(rooms, areRead, before)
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
    asPage()
    await does()
  }
  /** Android ends Chrome, and it starts anew for the next push. */
  const restartBrowser = () => {
    run++
    arriving = Promise.resolve()
    known.clear()
    start()
  }
  /** Somebody taps on it, and achat comes up at once. */
  const tap = async (tag, notification = shown.get(tag), comesUp = async () => {}) => {
    self.bringUp = async (to, cache, onUp) => {
      await comesUp()
      onUp()
    }
    known.add(tag)
    listeners.notificationclick({notification, action: '', waitUntil: keepAwake})
    await vi.advanceTimersByTimeAsync(0)
  }
  const remind = async id => {
    listeners.push({data: {json: () => ({type: 'reminder', id})}, waitUntil: keepAwake})
    await vi.advanceTimersByTimeAsync(0)
  }
  /** Somebody swipes it away. */
  const dismiss = tag => {
    shown.delete(tag)
    known.delete(tag)
    screen.delete(tag)
  }
  /** What the app does once it has heard of messages, or of what was read: how many are unread in the room itself and in threads. */
  const tell = async (roomId, heard, room, {threads = {}, isSure = false, heardUntil, reading} = {}) => {
    rooms[roomId].counts = {
      all: {left: Object.values(threads).reduce((sum, {left}) => sum + left, room), heard: [...Object.values(threads).flatMap(({heard}) => heard), ...heard]},
      room: {left: room, heard}, threads,
    }
    let done
    listeners.message({data: {countAgain: {isSure, heardUntil, reading}}, waitUntil: promise => (done = promise)})
    await vi.advanceTimersByTimeAsync(0)
    return done
  }
  return {get self() { return self }, start, restartBrowser, tap, remind, isAwake: () => awaited.size > 0, dismiss, push, pushInSeries, kept, shown, screen, history, now, choose, read, tell, act, signOut, breakAt, setAppBadge}
}
