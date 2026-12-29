// A device for the tests of public/sw.js that keeps the notifications it shows.
import {readFileSync} from 'node:fs'
import {vi} from 'vitest'
import {clearReadNotifications} from '../src/features/messagePush.ts'

export const [GROUP, CHAT, SECRET] = ['!group:x', '!chat:x', '!secret:x']
export const ROOMS = {[GROUP]: {name: 'Dinner', encrypted: false}, [CHAT]: {name: 'Bob', person: '@bob:x', encrypted: true}, [SECRET]: {name: 'Plans', encrypted: true}}
export const ME = '@me:x'
export const BOB = {id: '@bob:x', name: 'Bob'}

/** Runs the real files. */
export const device = ({show = 'message', rooms = structuredClone(ROOMS), pictures = {}, windows = [], decryptMessage = async () => undefined, before = async () => {}, after = async () => {}, slowly = async () => {}, put, opensAddress} = {}) => {
  const kept = {'/rooms': rooms, '/me': {id: ME}, ...(show && {'/show': {show, opensAddress}}), ...Object.fromEntries(Object.entries(pictures).map(([id, icon]) => [`/picture/${encodeURIComponent(id)}`, {icon}]))}
  const caches = {open: async () => ({match: async path => kept[path] && Response.json(kept[path]), put: put ?? (async (path, answer) => { kept[path] = await answer.json() })})}
  const shown = new Map()
  const history = []
  const setAppBadge = vi.fn()
  const listeners = {}
  const self = {
    location: {origin: 'https://achat.example'},
    addEventListener: (type, listener) => (listeners[type] = listener), navigator: {setAppBadge, userAgent: 'Browser/1'}, clients: {matchAll: async () => windows.map(one => ({url: 'https://achat.example/', ...one}))},
    registration: {
      showNotification: async (title, {body, icon, tag, data, silent, renotify, actions, navigate}) => {
        await before(tag)
        history.push({title, body, icon, silent, renotify, actions, data, navigate})
        const one = {tag, title, body, data, actions, close: () => shown.get(tag) === one && shown.delete(tag)}
        shown.set(tag, one)
        await after()
      },
      getNotifications: async ({tag} = {}) => {
        const found = tag === undefined ? [...shown.values()] : [shown.get(tag)].filter(Boolean)
        await slowly(tag)
        return found
      },
    },
  }
  const load = path => new Function('self', 'caches', 'importScripts', readFileSync(`public${path}`, 'utf8'))(self, caches, (...paths) => paths.forEach(load))
  load('/sw.js')
  self.decryptMessage = decryptMessage
  let sent = 0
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
    delete kept['/show']
    delete kept['/rooms']
    delete kept['/me']
    delete kept['/texts']
    shown.clear()
  }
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
  return {push, kept, shown, history, now, choose, read, tell, act, signOut, setAppBadge}
}
