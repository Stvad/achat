// public/start.js where the browser tests can't take it: an answer that breaks off, and how often it loads the page again. The rest is in
// half-deployed.scenario.mjs and offline.scenario.mjs.
import {readFileSync} from 'node:fs'
import {beforeEach, expect, it, vi} from 'vitest'

const brokenOff = () => new Response(new ReadableStream({start: body => body.error(new TypeError('cut'))}))
const button = () => document.querySelector('button')
/** A page whose own script didn't run. `kept` is the page that the service worker has. Time goes a hundred times faster. */
const load = (fetch, {kept, hasCaches = true} = {}) => {
  document.body.innerHTML = '<div id="root"></div>'
  const location = {reload: vi.fn()}
  const caches = {match: vi.fn(async (path, {cacheName}) => path === '/' && readFileSync('public/sw.js', 'utf8').includes(`CACHE = '${cacheName}'`) ? kept : undefined)}
  new Function('fetch', 'setTimeout', 'location', 'caches', readFileSync('public/start.js', 'utf8'))(fetch, (act, ms) => setTimeout(act, ms / 100), location, hasCaches ? caches : undefined)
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

const offline = async () => { throw new TypeError('offline') }
const saysSo = () => vi.waitFor(() => expect(button()?.textContent).toBe('Try again'))

it('loads the page again without a connection if there’s a version on this device, but only once, and says so if that didn’t help', async () => {
  const first = load(offline, {kept: new Response('a page')})
  await vi.waitFor(() => expect(first.reload).toHaveBeenCalledOnce())
  expect(button()).toBeNull()
  const second = load(offline, {kept: new Response('a page')})
  await saysSo()
  expect(second.reload).not.toHaveBeenCalled()
  button().click()
  expect(second.reload).toHaveBeenCalledOnce()
})

it('takes a server that never answers for no connection, and storage that never does for none kept', async () => {
  const never = () => new Promise(() => {})
  const {reload} = load(never, {kept: new Response('a page')})
  await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
  sessionStorage.clear()
  load(never, {kept: never()})
  await vi.waitFor(() => expect(button()?.textContent).toBe('Try again'), 5000)
})

it('waits for the newest version if only a single request is lost', async () => {
  const answers = [offline, async () => new Response('<script src="/assets/index-2.js">')]
  const fetch = vi.fn((path, options) => path === '/' ? (answers.shift() ?? offline)() : options.cache === 'reload' ? Promise.resolve(new Response('script')) : offline())
  const {reload} = load(fetch, {kept: new Response('a page')})
  await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
  expect(fetch).toHaveBeenLastCalledWith('/assets/index-2.js', {cache: 'reload'})
})

const unreadable = () => new Response(new ReadableStream({start: body => body.error(new TypeError('the browser has lost it'))}))
it.each([['there’s none', {}], ['that can’t be read', {kept: unreadable()}], ['it’s empty', {kept: new Response('')}], ['nobody can tell', {hasCaches: false}]])(
  'doesn’t load it again without a connection if %s, because the browser would show a page of its own', async (_, having) => {
    const {reload} = load(offline, having)
    await saysSo()
    expect(reload).not.toHaveBeenCalled()
  })

it('says so also where nothing can be noted', async () => {
  vi.stubGlobal('sessionStorage', {getItem: () => null, setItem: () => { throw new DOMException('full', 'QuotaExceededError') }})
  const {reload} = load(offline, {kept: new Response('a page')})
  await saysSo()
  expect(reload).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})
