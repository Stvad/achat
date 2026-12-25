// @vitest-environment node
// The parts of public/sw.js that scripts/push-test.mjs can't reach in a real browser.
import {readFileSync} from 'node:fs'
import {expect, it, vi} from 'vitest'

const ping = {pingId: 'p', deviceId: 'd', sentAt: 0}

/** Runs the real file. `fire` resolves when everything passed to waitUntil has settled. */
const start = ({windows = [], status = 204, showNotification = vi.fn(async () => {})} = {}) => {
  const [listeners, stored] = [{}, new Map()]
  const cache = {
    keys: async () => [...stored.keys()], match: async key => stored.get(key)?.clone(),
    put: async (key, value) => void stored.set(key, value), delete: async key => stored.delete(key),
  }
  const server = {status, fetch: vi.fn(async () => new Response(null, {status: server.status}))}
  const openWindow = vi.fn()
  const self = {
    addEventListener: (type, listener) => (listeners[type] = listener), location: {origin: 'https://achat.example'},
    registration: {showNotification}, clients: {matchAll: async () => windows, openWindow},
  }
  new Function('self', 'caches', 'fetch', readFileSync('public/sw.js', 'utf8'))(self, {open: async () => cache}, server.fetch)
  const fire = async (type, event) => {
    const waits = []
    listeners[type]({...event, waitUntil: promise => waits.push(promise)})
    await Promise.all(waits)
  }
  return {fire, stored, server, openWindow, showNotification}
}

it('keeps a report while the server is failing', async () => {
  const {fire, stored, server} = start({status: 503})
  await fire('push', {data: {json: () => ping}})
  expect(stored.size).toBe(1)
  server.status = 204
  await fire('message', {data: 'send-push-reports'})
  expect(server.fetch).toHaveBeenCalledTimes(2)
  expect(stored.size).toBe(0)
})

it('does not claim arrival when the notification could not be shown', async () => {
  const {fire, stored, server} = start({showNotification: () => Promise.reject(new Error('blocked'))})
  await expect(fire('push', {data: {json: () => ping}})).rejects.toThrow('blocked')
  expect(stored.size).toBe(0)
  expect(server.fetch).not.toHaveBeenCalled()
})

it('shows a notification for a push with no content', async () => {
  const {fire, showNotification} = start()
  await fire('push', {data: null})
  expect(showNotification).toHaveBeenCalledOnce()
})

it('goes to the open app when a notification is tapped, or opens it', async () => {
  const notification = {close: vi.fn()}
  const open = {focus: vi.fn()}
  const running = start({windows: [open]})
  await running.fire('notificationclick', {notification})
  expect(notification.close).toHaveBeenCalledOnce()
  expect(open.focus).toHaveBeenCalledOnce()
  expect(running.openWindow).not.toHaveBeenCalled()

  const closed = start()
  await closed.fire('notificationclick', {notification})
  expect(closed.openWindow).toHaveBeenCalledWith('/')
})
