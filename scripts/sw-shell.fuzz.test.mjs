// @vitest-environment node
import {readFileSync} from 'node:fs'
import fc from 'fast-check'
import {afterEach, describe, expect, it, vi} from 'vitest'
import {fuzz} from '../src/fuzz.testing'

// Opening achat again and again, while deploys go out, the connection drops, hangs or crawls at any request,
// the server is in trouble, and the browser's storage fails. Runs the real public/sw.js.

const turns = async count => { for (let i = 0; i < count; i++) await new Promise(resolve => setImmediate(resolve)) }
const never = () => new Promise(() => {})

/** Each engine is built some days after the one before. */
const untilOf = engine => new Date(Date.UTC(2027, 0, 10 + engine)).toISOString().slice(0, 10)

const setUp = () => {
  const stored = new Map()
  /** `fate` says what happens to each request, one after the other. After that, they work. */
  const world = {version: 1, engine: 1, now: Date.parse('2027-01-01'), isUrgent: false, isOnline: true, hasTrouble: false, isStorageBroken: false, fate: []}
  const pathOf = request => new URL(request.url ?? request, 'https://achat.example').pathname
  const partsOf = (version, engine) => [`/assets/index-${version}.js`, `/assets/worker-${version}.js`, `/assets/sable_wasm_bg-${engine}.wasm`]
  const works = value => (world.isStorageBroken ? Promise.reject(new Error('the storage is broken')) : Promise.resolve(value))
  const cache = {
    match: async request => works(stored.get(pathOf(request))?.clone()),
    // As the real one: nothing is kept of a download that breaks off.
    put: async (request, response) => {
      const [body, headers] = [await response.arrayBuffer(), new Headers(response.headers)]
      await works()
      if (world.isFullFor && pathOf(request).includes(world.isFullFor)) throw new Error('the device is full')
      stored.set(pathOf(request), new Response(body, {headers}))
    },
    keys: async () => {
      if (world.isListingSlow) await turns(20)
      return works([...stored.keys()].map(path => ({url: `https://achat.example${path}`})))
    },
    delete: async request => works(stored.delete(pathOf(request))),
  }
  const network = async request => {
    // Where it had got to when it was asked: a deploy doesn't change an answer that's on its way.
    const {version: servedVersion, engine: servedEngine, isUrgent} = world
    const olderUntil = isUrgent ? '2026-12-31' : untilOf(servedEngine)
    const fate = world.fate.shift() ?? 'works'
    world.asked?.(pathOf(request))
    if (!world.isOnline || fate === 'fails') throw new TypeError('offline')
    if (fate === 'hangs') return never()
    if (fate === 'crawls') await turns(12)
    if (fate === 'takes very long') await turns(80)
    if (world.isWifiPage) return new Response('Welcome', {headers: {'content-type': 'text/html'}})
    if (world.hasTrouble) return new Response('sorry', {status: 503})
    const path = pathOf(request)
    if (fate === 'in pieces') return new Response(new ReadableStream({start: body => { world.send = piece => (piece ? body.enqueue(new TextEncoder().encode(piece)) : body.close()) }}), {headers: {'content-type': 'application/wasm'}})
    const answer = (text, type) => new Response(fate === 'breaks off'
      ? new ReadableStream({start: body => { body.enqueue(new TextEncoder().encode(text.slice(0, 5))); body.error(new TypeError('cut')) }}) : text, {headers: {'content-type': type}})
    if (path === '/version.txt') return answer('abc', 'text/plain')
    const parts = partsOf(servedVersion, servedEngine)
    if (path !== '/' && !parts.includes(path)) return new Response('nothing', {status: 404, headers: {'content-type': 'text/plain'}}) // a deploy took it away
    return parts.includes(path) ? answer(path.includes('index') ? `${path} import("./emoji-${servedVersion}.js")` : path, 'text/javascript') : answer(`page ${servedVersion} ${servedEngine} <script type="module" crossorigin src="${parts[0]}"></script> <meta name="older-until" content="${olderUntil}"> ${parts.join(' ')}`, 'text/html; charset=utf-8')
  }
  const start = () => {
    const listeners = {}
    const self = {addEventListener: (type, listener) => (listeners[type] = listener), location: {origin: 'https://achat.example'}, clients: {matchAll: async () => [{postMessage: news => void told.push(news)}]}}
    // Long enough for all that isn't slow.
    const wait = act => void turns(8).then(act)
    new Function('self', 'caches', 'fetch', 'importScripts', 'setTimeout', 'Date', readFileSync('public/sw.js', 'utf8'))(self, {open: async () => works(cache)}, network, () => {}, wait, {now: () => world.now, parse: Date.parse})
    return listeners
  }
  /** What its pages have heard. */
  const told = []
  let worker = start()
  const ask = async (path, mode = 'cors') => {
    let answer
    worker.fetch({request: {method: 'GET', url: `https://achat.example${path}`, mode}, respondWith: promise => (answer = promise), waitUntil: () => {}})
    // Somebody gives up on what never comes.
    const response = await Promise.race([answer, turns(40).then(() => { throw new Error('it hangs') })])
    return response.text()
  }
  /** What the page says once the engine runs. */
  const sayStarted = version => {
    const waits = []
    worker.message({data: {started: `/assets/index-${version}.js`}, waitUntil: promise => waits.push(promise)})
    return Promise.all(waits)
  }
  /** What the page and the engine's worker ask for, one after the other. Null unless all of it came and fits together. */
  const open = async () => {
    world.now += 5000 // it takes a while to close it and come back
    try {
      const [, version, engine] = /^page (\d+) (\d+)/.exec(await ask('/', 'navigate')) ?? []
      if (!version) return null
      for (const part of partsOf(version, engine)) if (!(await ask(part)).startsWith(part)) return null
      void sayStarted(version)
      return Number(version)
    } catch {
      return null
    }
  }
  const sayTo = data => new Promise(resolve => worker.message({data, waitUntil: promise => resolve(promise)}))
  return {world, open, ask, stored, sayStarted, sayTo, told, end: () => { worker = start() }}
}

const fate = fc.oneof({weight: 5, arbitrary: fc.constant('works')}, {weight: 4, arbitrary: fc.constantFrom('fails', 'hangs', 'crawls', 'breaks off')})
const step = fc.record({
  act: fc.constantFrom('open', 'open', 'open', 'deploy', 'deploy an engine', 'deploy an urgent engine', 'open offline', 'open with trouble at the server', 'open with broken storage', 'look at another page', 'end the worker'),
  fate: fc.array(fate, {maxLength: 8}),
})

fuzz('opens with a connection, with what’s new or while a new engine is on its way with what was, and in any trouble as long as it has opened before', 150, fc.asyncProperty(fc.array(step, {maxLength: 20, size: 'max'}), async steps => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, open, ask, end} = setUp()
  let hasOpened = false
  const engines = new Map([[1, 1]])
  /** The version that was on its way when nothing went wrong, so by now it's here. */
  let awaited = null
  let newestEngine = 0
  for (const {act, fate} of steps) {
    if (act.startsWith('deploy')) {
      world.version++
      if (act !== 'deploy') {
        world.engine++
        world.isUrgent = act !== 'deploy an engine'
      }
      engines.set(world.version, world.engine)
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
    const isClean = act === 'open' && fate.every(each => each === 'works')
    if (isClean) expect(engines.get(version), 'never back to an older engine once a newer one ran').toBeGreaterThanOrEqual(newestEngine)
    // With broken storage it wrote nothing.
    if (version !== null && act !== 'open with broken storage') newestEngine = Math.max(newestEngine, engines.get(version))
    if (act === 'open with broken storage') expect(version, act).toBe(world.version)
    // Nothing went wrong, so it's the newest, or one with an older engine, once and if it may.
    else if (isClean) {
      if (version === world.version) awaited = null
      else {
        expect([engines.get(version) < world.engine, world.isUrgent, awaited === world.version]).toEqual([true, false, false])
        awaited = world.version
      }
    }
    // Not when something went wrong with a version that is new here: its page came, but its parts can't.
    else if (act !== 'open' && hasOpened) expect(version, act).not.toBeNull()
    await turns(30) // what it goes on keeping
    hasOpened ||= act === 'open' && version !== null && fate.every(each => each === 'works')
    if (act === 'open with broken storage') awaited = null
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
    const version = await open()
    await turns(30)
    if (at === 2) end()
    Object.assign(world, {isOnline: false, fate: []})
    const offline = await open()
    expect(offline, 'the one before, or the new one if all of it came in the end').not.toBeNull()
    if (version) expect(offline, 'not an older one than has run').toBeGreaterThanOrEqual(version)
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

it('opens without a connection after the very first visit, when nothing came through here yet', async () => {
  const {world, open, sayStarted} = setUp()
  await sayStarted(1)
  world.isOnline = false
  expect(await open()).toBe(1)
})

it('deletes what only older versions used, and nothing that the running one still needs', async () => {
  const {world, open, stored} = setUp()
  const kept = () => [...stored.keys()].filter(path => path.startsWith('/assets/')).sort()
  expect(await open()).toBe(1)
  await turns(30)
  stored.set('/assets/emoji-1.js', new Response(''))
  Object.assign(world, {version: 2, fate: ['crawls']})
  expect(await open(), 'the one before, meanwhile').toBe(1)
  await turns(60)
  expect(kept()).toEqual(expect.arrayContaining(['/assets/index-1.js', '/assets/index-2.js']))
  stored.set('/assets/emoji-2.js', new Response(''))
  expect(await open()).toBe(2)
  await turns(30)
  expect(kept()).toEqual(['/assets/emoji-2.js', '/assets/index-2.js', '/assets/sable_wasm_bg-1.wasm', '/assets/worker-2.js'])
})

it('deletes nothing while a version is on its way that may use it again, as after taking a deploy back', async () => {
  const {world, open, ask, sayStarted} = setUp()
  expect(await open()).toBe(1)
  await turns(30)
  world.version = 2
  expect(await open()).toBe(2)
  Object.assign(world, {version: 1, fate: ['works', 'crawls', 'crawls']})
  await ask('/', 'navigate')
  await turns(3)
  await sayStarted(2)
  await turns(60)
  world.isOnline = false
  expect(await open()).toBe(1)
})

it('deletes nothing of an older version that still runs after a newer one was kept', async () => {
  const {world, ask, open, stored, sayStarted} = setUp()
  expect(await open()).toBe(1)
  await turns(30)
  Object.assign(world, {version: 2, fate: ['crawls']})
  await ask('/', 'navigate')
  await turns(60)
  expect(await stored.get('/').clone().text()).toMatch(/^page 2/)
  await sayStarted(1)
  expect([...stored.keys()]).toContain('/assets/worker-1.js')
})

it.each(['one tab', 'also an older version in another tab'])('keeps a version whole although older files are being deleted just then, with %s', async tabs => {
  const {world, open, stored, sayStarted} = setUp()
  expect(await open()).toBe(1)
  await turns(30)
  const first = [...stored]
  world.version = 2
  expect(await open()).toBe(2)
  await turns(30)
  first.forEach(([path, response]) => path !== '/' && stored.set(path, response)) // not deleted yet
  world.isListingSlow = true
  void sayStarted(2)
  if (tabs !== 'one tab') void sayStarted(1) // has nothing to delete, so it's done at once
  await turns(4)
  world.version = 1 // the deploy is taken back
  expect(await open()).toBe(1)
  await turns(80)
  world.isOnline = false
  expect(await open()).toBe(1)
})

describe('when a new version runs that can’t be kept', () => {
  const run = async engine => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const {world, open} = setUp()
    expect(await open()).toBe(1)
    await turns(30)
    Object.assign(world, {version: 2, engine, isFullFor: 'worker-2'})
    if (engine === 2) {
      expect(await open(), 'it goes on with the one before').toBe(1)
      world.now = Date.parse('2027-02-01')
    }
    expect(await open()).toBe(2)
    await turns(30)
    world.isOnline = false
    const version = await open()
    Object.assign(world, {isOnline: true, isFullFor: null})
    expect(await open()).toBe(2)
    await turns(30)
    world.isOnline = false
    expect(await open(), 'once there’s space again').toBe(2)
    vi.restoreAllMocks()
    return version
  }
  it('opens the one before, offline, when that has the same engine', async () => {
    expect(await run(1)).toBe(1)
  })
  it('opens none when the engine is another: it may have changed what’s stored', async () => {
    expect(await run(2)).toBeNull()
  })
})

it('still opens a newer version that was kept while an older one runs', async () => {
  const {world, ask, open, sayStarted} = setUp()
  expect(await open()).toBe(1)
  await turns(30)
  Object.assign(world, {version: 2, engine: 2, fate: ['crawls']})
  await ask('/', 'navigate')
  await turns(60)
  await sayStarted(1)
  world.isOnline = false
  expect(await open()).toBe(2)
})

it('goes on opening the kept version while a newer one is on its way and an even older one still runs', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, ask, open, sayStarted} = setUp()
  world.version = 2
  expect(await open()).toBe(2)
  await turns(30)
  Object.assign(world, {version: 3, engine: 3, fate: ['works', 'fails', 'fails', 'fails']})
  await ask('/', 'navigate')
  await turns(30)
  await sayStarted(1)
  world.isOnline = false
  expect(await open()).toBe(2)
  vi.restoreAllMocks()
})

it('keeps a new version from what has come, when the connection goes as soon as it runs', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, open} = setUp()
  expect(await open()).toBe(1)
  await turns(30)
  // One part fails at first, so it isn't kept right away, and by the time it runs the connection is gone.
  Object.assign(world, {version: 2, engine: 2, isUrgent: true, fate: ['works', 'works', 'fails', 'works', 'works', 'fails']})
  expect(await open()).toBe(2)
  world.isOnline = false
  await turns(30)
  expect(await open()).toBe(2)
  vi.restoreAllMocks()
})

describe('while a new engine is on its way', () => {
  /** Has version 1, and version 2 with another engine is out. `fate` is for its page and parts, in that order. */
  const begin = async (fate = []) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const phone = setUp()
    expect(await phone.open()).toBe(1)
    await turns(30)
    phone.told.length = 0
    Object.assign(phone.world, {version: 2, engine: 2, fate})
    return phone
  }
  afterEach(() => { vi.restoreAllMocks() })
  const isKept = async ({stored}) => /^page 2/.test(await stored.get('/').clone().text())

  it('goes on with the version before, says when the new one is here, and opens that next', async () => {
    const phone = await begin(['works', 'works', 'works', 'crawls'])
    expect(await phone.open()).toBe(1)
    expect(phone.told).toEqual([])
    await turns(30)
    expect(phone.told).toEqual([{here: '/assets/index-2.js'}])
    expect(await phone.open()).toBe(2)
  })

  it('doesn’t ask again for what’s still coming in when it’s opened anew, but for what hangs', async () => {
    for (const [fate, times] of [['takes very long', 1], ['hangs', 2]]) {
      const phone = await begin()
      const asked = []
      const fates = ['works', 'works', 'works', fate]
      phone.world.fate = {shift: () => fates.shift()}
      phone.world.asked = path => path.includes('wasm') && asked.push(path)
      expect(await phone.open()).toBe(1)
      if (fate !== 'hangs') phone.world.now -= 5000 // it has just heard of it
      expect(await phone.open()).toBe(1)
      await turns(120)
      expect([fate, asked.length, await isKept(phone)]).toEqual([fate, times, true])
    }
  })

  it('lets a slow one go on for however long it takes, as long as something arrives', async () => {
    const phone = await begin(['works', 'works', 'works', 'in pieces'])
    expect(await phone.open()).toBe(1)
    const asked = []
    phone.world.asked = path => path.includes('wasm') && asked.push(path)
    for (const piece of ['/assets/', 'sable_wasm_bg-2', '.wasm']) {
      phone.world.now += 60_000
      phone.world.send(piece)
      await turns(5)
      phone.world.now -= 5000 // so it's opened right after that
      expect(await phone.open()).toBe(1)
    }
    phone.world.send(null)
    await turns(30)
    expect([asked, await isKept(phone), await phone.open()]).toEqual([[], true, 2])
  })

  it('keeps the files that have come for the next time, also if achat is opened without a connection in between', async () => {
    const phone = await begin(['works', 'works', 'works', 'breaks off'])
    expect(await phone.open()).toBe(1)
    await turns(30)
    phone.end()
    phone.world.isOnline = false
    expect(await phone.open()).toBe(1)
    await turns(30)
    phone.end()
    const asked = []
    Object.assign(phone.world, {isOnline: true, fate: [], asked: path => path.startsWith('/assets/') && asked.push(path)})
    expect(await phone.open()).toBe(1)
    await turns(30)
    expect(asked).toEqual(['/assets/sable_wasm_bg-2.wasm'])
    expect(await isKept(phone)).toBe(true)
  })

  it.each(['the day has passed', 'it’s urgent'])('waits for the new one when %s, whatever the kept page says', async why => {
    const phone = await begin()
    phone.stored.set('/', new Response((await phone.stored.get('/').clone().text()).replace(untilOf(1), '1999-01-01'), {headers: {'content-type': 'text/html'}}))
    if (why === 'it’s urgent') phone.world.isUrgent = true
    else phone.world.now = Date.parse('2027-02-01')
    expect(await phone.open()).toBe(2)
  })

  it('opens the new one at once when a file of the one before is gone', async () => {
    const phone = await begin()
    phone.stored.delete('/assets/worker-1.js')
    expect(await phone.open()).toBe(2)
  })

  it('gets it for a page that has been open for long, and says so when it’s here or can’t be kept', async () => {
    for (const isFullFor of [null, 'worker-2']) {
      const phone = await begin()
      phone.world.isFullFor = isFullFor
      await phone.sayTo('keep-newest')
      await turns(30)
      expect([phone.told, await isKept(phone)]).toEqual([[{here: '/assets/index-2.js'}], !isFullFor])
    }
  })

  it('starts again what hangs, for a page that stays open', async () => {
    const phone = await begin(['works', 'works', 'works', 'hangs'])
    const asked = []
    phone.world.asked = path => path.includes('wasm') && asked.push(path)
    for (let i = 0; i < 4; i++) {
      void phone.sayTo('keep-newest')
      await turns(30)
      phone.world.now += 15 * 60_000
    }
    expect([asked.length, phone.told[0]]).toEqual([2, {here: '/assets/index-2.js'}])
  })

  it.each(['full', 'fails', 'breaks off'])('offers it only if reloading opens it, and not the one before again: %s', async how => {
    const phone = await begin()
    for (let round = 0; round < 3; round++) {
      if (how === 'full') phone.world.isFullFor = 'wasm'
      else phone.world.fate = ['works', ...(round ? [] : ['works', 'works']), how]
      phone.told.length = 0
      await phone.sayTo('keep-newest')
      await turns(30)
      const isOffered = phone.told.length > 0
      if (how !== 'full') phone.world.fate = ['works', how]
      const version = await phone.open()
      if (isOffered) expect(version).toBe(2)
      await turns(30)
    }
  })

  it('waits for the engine also after a small part has failed, or the browser may end us and lose it', async () => {
    const phone = await begin(['works', 'fails', 'works', 'takes very long'])
    await phone.sayTo('keep-newest')
    expect([...phone.stored.keys()]).toContain('/assets/sable_wasm_bg-2.wasm')
  })

  it('opens the newest as soon as its engine is here, whatever small part isn’t', async () => {
    const phone = await begin(['works', 'fails', 'works', 'works'])
    expect(await phone.open()).toBe(1)
    await turns(30)
    phone.world.version = 3
    expect(await phone.open()).toBe(3)
  })

  it('never goes back to the older engine once the newer one ran, also when that didn’t come through here', async () => {
    const phone = await begin()
    await phone.sayStarted(2) // somebody has reloaded past the service worker
    await turns(30)
    expect(await phone.open()).toBe(2)
  })

  it('opens the older engine at once when the newer one is taken back', async () => {
    const phone = await begin()
    await phone.open()
    await turns(30)
    expect(await phone.open()).toBe(2)
    await turns(30)
    Object.assign(phone.world, {version: 3, engine: 1})
    expect(await phone.open()).toBe(3)
  })

  it('says it to a version that started only after the new one was here', async () => {
    const phone = await begin()
    await phone.ask('/', 'navigate')
    await turns(30)
    phone.told.length = 0
    await phone.sayStarted(1)
    expect(phone.told).toEqual([{here: '/assets/index-2.js'}])
  })
})

it('offers nothing on the newest version when its page can’t be noted', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, open, told} = setUp()
  expect(await open()).toBe(1)
  await turns(30)
  told.length = 0
  Object.assign(world, {version: 2, isFullFor: 'newest'})
  expect(await open()).toBe(2)
  await turns(30)
  expect(told).toEqual([])
  vi.restoreAllMocks()
})
