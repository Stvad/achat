// @vitest-environment node
import {readFileSync} from 'node:fs'
import fc from 'fast-check'
import {expect, it, vi} from 'vitest'
import {fuzz} from '../src/fuzz.testing'

// Opening achat again and again, while deploys go out, the connection drops, hangs or crawls at any request,
// the server is in trouble, and the browser's storage fails. Runs the real public/sw.js.

const turns = async count => { for (let i = 0; i < count; i++) await new Promise(resolve => setImmediate(resolve)) }
const never = () => new Promise(() => {})

const setUp = () => {
  const stored = new Map()
  /** `fate` says what happens to each request, one after the other. After that, they work. */
  const world = {version: 1, engine: 1, isOnline: true, hasTrouble: false, isStorageBroken: false, fate: []}
  const pathOf = request => new URL(request.url ?? request, 'https://achat.example').pathname
  const partsOf = (version, engine) => [`/assets/index-${version}.js`, `/assets/worker-${version}.js`, `/assets/sable_wasm_bg-${engine}.wasm`]
  const works = value => (world.isStorageBroken ? Promise.reject(new Error('the storage is broken')) : Promise.resolve(value))
  const cache = {
    match: async request => works(stored.get(pathOf(request))?.clone()),
    // As the real one: nothing is kept of a download that breaks off.
    put: async (request, response) => {
      const [body, headers] = [await response.arrayBuffer(), new Headers(response.headers)]
      await works()
      stored.set(pathOf(request), new Response(body, {headers}))
    },
  }
  const network = async request => {
    // Where it had got to when it was asked: a deploy doesn't change an answer that's on its way.
    const {version: servedVersion, engine: servedEngine} = world
    const fate = world.fate.shift() ?? 'works'
    if (!world.isOnline || fate === 'fails') throw new TypeError('offline')
    if (fate === 'hangs') return never()
    if (fate === 'crawls') await turns(12)
    if (fate === 'takes very long') await turns(80)
    if (world.isWifiPage) return new Response('Welcome', {headers: {'content-type': 'text/html'}})
    if (world.hasTrouble) return new Response('sorry', {status: 503})
    const path = pathOf(request)
    const answer = (text, type) => new Response(fate === 'breaks off'
      ? new ReadableStream({start: body => { body.enqueue(new TextEncoder().encode(text.slice(0, 5))); body.error(new TypeError('cut')) }}) : text, {headers: {'content-type': type}})
    if (path === '/version.txt') return answer('abc', 'text/plain')
    const parts = partsOf(servedVersion, servedEngine)
    // For a file that a deploy took away, the server answers with the app's page.
    return parts.includes(path) ? answer(path, 'text/javascript') : answer(`page ${servedVersion} ${servedEngine} ${parts.join(' ')}`, 'text/html; charset=utf-8')
  }
  const start = () => {
    const listeners = {}
    const self = {addEventListener: (type, listener) => (listeners[type] = listener), location: {origin: 'https://achat.example'}, clients: {matchAll: async () => []}}
    // Long enough for all that isn't slow.
    const wait = act => void turns(8).then(act)
    new Function('self', 'caches', 'fetch', 'importScripts', 'setTimeout', readFileSync('public/sw.js', 'utf8'))(self, {open: async () => works(cache)}, network, () => {}, wait)
    return listeners
  }
  let worker = start()
  const ask = async (path, mode = 'cors') => {
    let answer
    worker.fetch({request: {method: 'GET', url: `https://achat.example${path}`, mode}, respondWith: promise => (answer = promise), waitUntil: () => {}})
    // Somebody gives up on what never comes.
    const response = await Promise.race([answer, turns(40).then(() => { throw new Error('it hangs') })])
    return response.text()
  }
  /** What the page and the engine's worker ask for, one after the other. Null unless all of it came and fits together. */
  const open = async () => {
    try {
      const [, version, engine] = /^page (\d+) (\d+)/.exec(await ask('/', 'navigate')) ?? []
      if (!version) return null
      for (const part of partsOf(version, engine)) if (await ask(part) !== part) return null
      return Number(version)
    } catch {
      return null
    }
  }
  return {world, open, ask, stored, end: () => { worker = start() }}
}

const fate = fc.oneof({weight: 5, arbitrary: fc.constant('works')}, {weight: 4, arbitrary: fc.constantFrom('fails', 'hangs', 'crawls', 'breaks off')})
const step = fc.record({
  act: fc.constantFrom('open', 'open', 'open', 'deploy', 'deploy an engine', 'open offline', 'open with trouble at the server', 'open with broken storage', 'look at another page', 'end the worker'),
  fate: fc.array(fate, {maxLength: 8}),
})

fuzz('opens with a connection, with what’s new, and in any trouble as long as it has opened before', 150, fc.asyncProperty(fc.array(step, {maxLength: 20, size: 'max'}), async steps => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, open, ask, end} = setUp()
  let hasOpened = false
  for (const {act, fate} of steps) {
    if (act.startsWith('deploy')) {
      world.version++
      if (act === 'deploy an engine') world.engine++
      continue
    }
    if (act === 'end the worker') {
      end()
      continue
    }
    Object.assign(world, {isOnline: act !== 'open offline', hasTrouble: act === 'open with trouble at the server', isStorageBroken: act === 'open with broken storage', fate: act === 'open' ? [...fate] : []})
    if (act === 'look at another page') {
      await ask('/version.txt', 'navigate').catch(() => {})
      continue
    }
    const version = await open()
    if (act === 'open with broken storage') expect(version, act).toBe(world.version)
    // Nothing went wrong, so it's the newest.
    else if (act === 'open' && fate.every(each => each === 'works')) expect(version, act).toBe(world.version)
    // Not when something went wrong with a version that is new here: its page came, but its parts can't.
    else if (act !== 'open' && hasOpened) expect(version, act).not.toBeNull()
    await turns(30) // what it goes on keeping
    hasOpened ||= act === 'open' && version !== null && fate.every(each => each === 'works')
  }
  vi.restoreAllMocks()
}))

it('gets a new version onto a phone that is always slow', async () => {
  const {world, open} = setUp()
  expect(await open()).toBe(1)
  for (let deploy = 2; deploy < 5; deploy++) {
    Object.assign(world, {version: deploy, engine: deploy, fate: ['crawls']})
    expect(await open(), 'the one before, meanwhile').toBe(deploy - 1)
    await turns(40)
    world.fate = ['crawls']
    expect(await open()).toBe(deploy)
  }
})

it.each(['fails', 'hangs', 'breaks off'])('opens the version before when the connection %s in the middle of a new one', async how => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  for (let at = 1; at < 4; at++) {
    const {world, open, end} = setUp()
    expect(await open()).toBe(1)
    await turns(30)
    Object.assign(world, {version: 2, engine: 2, fate: [...Array(at).fill('works'), how]})
    await open()
    await turns(30)
    if (at === 2) end()
    Object.assign(world, {isOnline: false, fate: []})
    expect(await open()).toBe(1)
  }
  vi.restoreAllMocks()
})

it('waits for a slow server when there is nothing to show meanwhile, with broken storage too', async () => {
  for (const isStorageBroken of [false, true]) {
    const {world, open} = setUp()
    Object.assign(world, {isStorageBroken, fate: ['crawls']})
    expect(await open()).toBe(1)
  }
})

it('keeps the newest version when an older one is complete only after it', async () => {
  const {world, open, ask, stored} = setUp()
  world.fate = ['works', 'works', 'takes very long']
  await ask('/', 'navigate')
  await turns(5) // its parts are on their way
  Object.assign(world, {version: 2, fate: []})
  expect(await open()).toBe(2)
  await turns(120)
  expect(await stored.get('/').clone().text()).toMatch(/^page 2/)
})

it('keeps no page that names no parts, such as one for signing in to a wifi', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, open, ask, stored} = setUp()
  await open()
  await turns(30)
  world.isWifiPage = true
  expect(await ask('/', 'navigate')).toBe('Welcome')
  await turns(30)
  expect(await stored.get('/').clone().text()).toMatch(/^page 1/)
  vi.restoreAllMocks()
})

it('loads each part once, although the page asks for it while it’s being kept', async () => {
  const {world, open} = setUp()
  const asked = []
  world.fate = {shift: () => { asked.push('one') }}
  expect(await open()).toBe(1)
  await turns(30)
  expect(asked.length).toBe(4)
})
