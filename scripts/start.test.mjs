// public/start.js where the browser tests can't take it: an answer that breaks off, and how often it loads the page again. The rest is in
// half-deployed.scenario.mjs and offline.scenario.mjs.
import {readFileSync} from 'node:fs'
import {beforeEach, expect, it, vi} from 'vitest'

const brokenOff = () => new Response(new ReadableStream({start: body => body.error(new TypeError('cut'))}))
const button = () => document.querySelector('button')
/** A page whose own script didn't run. `keeps`: the service worker has a version. */
const load = (fetch, {keeps = false, hasCaches = true} = {}) => {
  document.body.innerHTML = '<div id="root"></div>'
  const location = {reload: vi.fn()}
  const caches = {match: vi.fn(async () => keeps ? new Response('kept') : undefined)}
  new Function('fetch', 'setTimeout', 'location', 'caches', readFileSync('public/start.js', 'utf8'))(fetch, act => queueMicrotask(act), location, hasCaches ? caches : undefined)
  if (document.readyState !== 'complete') dispatchEvent(new Event('load'))
  return location
}
beforeEach(() => { sessionStorage.clear() })

it('still offers to try again when the newest page keeps breaking off while it’s read', async () => {
  const fetch = vi.fn(async () => brokenOff())
  load(fetch)
  await vi.waitFor(() => expect(button()?.textContent).toBe('Try again'))
  expect(fetch).toHaveBeenCalledTimes(10)
})

it('loads the page again without a connection if there’s a version on this device, but only once, and says so if that didn’t help', async () => {
  const fetch = vi.fn(async () => { throw new TypeError('offline') })
  const first = load(fetch, {keeps: true})
  await vi.waitFor(() => expect(first.reload).toHaveBeenCalledOnce())
  expect(fetch, 'at once').toHaveBeenCalledOnce()
  expect(button()).toBeNull()
  const second = load(fetch, {keeps: true})
  await vi.waitFor(() => expect(button()?.textContent).toBe('Try again'))
  expect(second.reload).not.toHaveBeenCalled()
  button().click()
  expect(second.reload).toHaveBeenCalledOnce()
})

it.each([['there’s none', {}], ['nobody can tell', {hasCaches: false}]])('doesn’t load it again without a connection if %s, because the browser would show a page of its own', async (_, having) => {
  const {reload} = load(async () => { throw new TypeError('offline') }, having)
  await vi.waitFor(() => expect(button()?.textContent).toBe('Try again'))
  expect(reload).not.toHaveBeenCalled()
})
