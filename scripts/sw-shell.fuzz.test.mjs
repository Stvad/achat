// @vitest-environment node
import {readdirSync, readFileSync} from 'node:fs'
import fc from 'fast-check'
import {expect, it} from 'vitest'
import {fuzz} from '../src/fuzz.testing'

// Opening achat again and again, while deploys go out, the connection drops at any request, the server is in
// trouble, and the browser's cache fails. Runs the real public/sw.js.

const turns = async count => { for (let i = 0; i < count; i++) await new Promise(resolve => setImmediate(resolve)) }

const setUp = () => {
  const [listeners, stored] = [{}, new Map()]
  const world = {deployed: 1, online: true, serverError: false, cacheFails: false, isSlow: false, dropsAfter: Infinity}
  const key = request => new URL(request.url ?? request, 'https://achat.example').pathname
  const works = value => (world.cacheFails ? Promise.reject(new Error('the cache is broken')) : Promise.resolve(value))
  const cache = {
    match: async request => works(stored.get(key(request))?.clone()),
    put: async (request, response) => works().then(() => void stored.set(key(request), response)),
    delete: async request => works(stored.delete(key(request))),
  }
  const network = async request => {
    if (!world.online || world.dropsAfter-- <= 0) throw new TypeError('offline')
    if (world.serverError) return new Response('sorry', {status: 503})
    const path = key(request)
    if (world.isSlow && path === '/') await turns(5) // longer than it waits for a page
    const [, version] = /-(\d+)\.\w+$/.exec(path) ?? []
    // For a file that a deploy took away, the server answers with the app's page.
    if (path === '/version.txt') return new Response('abc', {headers: {'content-type': 'text/plain'}})
    if (Number(version) === world.deployed) return new Response(path, {headers: {'content-type': 'text/javascript'}})
    return new Response(`page ${world.deployed}`, {headers: {'content-type': 'text/html; charset=utf-8'}})
  }
  const self = {addEventListener: (type, listener) => (listeners[type] = listener), location: {origin: 'https://achat.example'}, clients: {matchAll: async () => []}}
  const caches = {open: async () => works(cache), delete: async () => works(true)}
  new Function('self', 'caches', 'fetch', 'importScripts', 'setTimeout', readFileSync('public/sw.js', 'utf8'))(self, caches, network, () => {}, act => world.isSlow && setImmediate(act))
  const ask = async (path, mode = 'cors') => {
    let answer
    listeners.fetch({request: {method: 'GET', url: `https://achat.example${path}`, mode}, respondWith: promise => (answer = promise), waitUntil: () => {}})
    const response = await answer
    const text = await response.text()
    await turns(world.isSlow ? 10 : 1) // what it keeps
    return {ok: response.ok, text}
  }
  /** What the page and the engine's worker ask for, one after the other. Null unless all of it came and fits together. */
  const open = async () => {
    try {
      const page = await ask('/', 'navigate')
      const [, version] = /^page (\d+)$/.exec(page.text) ?? []
      if (!version) return null
      for (const name of [`/assets/index-${version}.js`, `/assets/sable_wasm_bg-${version}.wasm`]) if ((await ask(name)).text !== name) return null
      return Number(version)
    } catch {
      return null
    }
  }
  return {world, open, ask}
}

const step = fc.record({
  act: fc.constantFrom('open', 'open', 'deploy', 'open offline', 'open with a server error', 'open while the cache fails', 'open slowly', 'open slowly', 'look at another page'),
  dropsAfter: fc.oneof(fc.constant(Infinity), fc.nat(3)),
})

fuzz('opens with a connection, also a slow one and then with what’s new, and without one as long as it has opened before', 150, fc.asyncProperty(fc.array(step, {maxLength: 20, size: 'max'}), async steps => {
  const {world, open, ask} = setUp()
  let hasOpened = false
  /** What a slow connection has brought. */
  let brought = 0
  for (const {act, dropsAfter} of steps) {
    Object.assign(world, {online: act !== 'open offline', serverError: act === 'open with a server error', cacheFails: act === 'open while the cache fails', isSlow: act === 'open slowly', dropsAfter: act === 'open' ? dropsAfter : Infinity})
    if (act === 'deploy') world.deployed++
    else if (act === 'look at another page') await ask('/version.txt', 'navigate').catch(() => {})
    else {
      const version = await open()
      const wasConnected = act === 'open while the cache fails' || (act === 'open' && dropsAfter === Infinity)
      if (wasConnected) expect(version, act).toBe(world.deployed)
      else if (hasOpened && ['open offline', 'open with a server error'].includes(act)) expect(version, act).not.toBeNull()
      if (act === 'open slowly') {
        if (brought === world.deployed) expect(version, 'the second slow time').toBe(world.deployed)
        brought = world.deployed
      }
      if (version !== null && (act === 'open' || act === 'open slowly')) hasOpened = true
    }
  }
}))

it('opens offline what opened before, after a newer page came without its parts', async () => {
  const {world, open} = setUp()
  expect(await open()).toBe(1)
  Object.assign(world, {deployed: 2, dropsAfter: 1})
  expect(await open()).toBeNull()
  Object.assign(world, {online: false})
  expect(await open()).toBe(1)
  Object.assign(world, {online: true, dropsAfter: Infinity})
  expect(await open()).toBe(2)
  Object.assign(world, {online: false})
  expect(await open()).toBe(2)
})

it('goes by the engine’s real name', () => {
  const [, start] = /const ENGINE = '\/assets\/(.*)-'/.exec(readFileSync('public/sw.js', 'utf8'))
  expect(readdirSync('src/engine/generated')).toContain(`${start}.wasm`)
})
