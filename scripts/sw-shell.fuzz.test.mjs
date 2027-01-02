// @vitest-environment node
import {readFileSync} from 'node:fs'
import fc from 'fast-check'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {fuzz, mostly} from '../src/fuzz.testing'

// Opening achat again and again, while deploys go out, the connection drops, hangs or crawls at any request,
// the server is in trouble, and the browser's storage fails. Runs the real public/sw.js.

const turns = async count => { for (let i = 0; i < count; i++) await new Promise(resolve => setImmediate(resolve)) }
const never = () => new Promise(() => {})
/** The service worker's clock goes on by itself: half a second each turn, so that its looks at whether anything still comes are ten seconds apart. */
let turned = 0
const goOn = () => {
  turned++
  setImmediate(goOn).unref()
}
goOn()
const [TURN_MS, TURNS_PER_LOOK] = [500, 20]
/** Longer than it waits for downloads that bring nothing. */
const QUIET_TURNS = 8 * TURNS_PER_LOOK
const DAY = 24 * 60 * 60_000
/** What comes of a file before its download stalls or ends. */
const SHORT = 5

/** Each engine has a day of its own, from the one that came after it. `urgent` is the last for which all others had to stop. */
const olderThan = (engine, urgent) => Array.from({length: engine - 1}, (_, i) => `e${i + 1}=${i + 1 < urgent ? '2026-12-31' : new Date(Date.UTC(2027, 0, 11 + i)).toISOString().slice(0, 10)}`).join(' ')

const setUp = () => {
  const stored = new Map()
  const engineOf = new Map()
  /** `fate` says what happens to each request, one after the other. After that, they work. */
  const began = turned
  const world = {version: 1, engine: 1, now: Date.parse('2027-01-01'), urgent: 0, isOnline: true, hasTrouble: false, isStorageBroken: false, fate: [], noticesAfter: 0}
  const pathOf = request => new URL(request.url ?? request, 'https://achat.example').pathname
  const partsOf = (version, engine) => [`/assets/index-${version}.js`, `/assets/worker-${version}.js`, `/assets/sable_wasm_bg-${engine}.wasm`]
  /** One that the page names and nobody asks for before achat runs, such as that of the search. After `searchTakes` turns, if it's there. */
  const searchOf = version => (world.searchTakes === undefined ? [] : [`/assets/search-${version}.js`])
  const works = value => (world.isStorageBroken ? Promise.reject(new Error('the storage is broken')) : Promise.resolve(value))
  const lose = ({how, which, path}) => {
    const paths = path ? [path] : [...stored.keys()]
    const gone = {'the cache': () => stored.clear(), 'an entry': path => stored.delete(path), 'a body': path => stored.set(path, broken(path)), 'what’s in one': path => stored.set(path, new Response('', stored.get(path)))}
    const broken = path => new Response(new ReadableStream({start: body => body.error(new TypeError('the browser has lost it'))}), {headers: stored.get(path).headers})
    if (how === 'all bodies') paths.forEach(gone['a body'])
    else if (paths.length) gone[how](path ?? paths[which % paths.length])
  }
  /** The browser's storage loses something, now or after some more of what's asked of it: `{after, how, which}`. */
  const mayLose = () => {
    if (!world.loss || world.loss.after-- > 0) return
    lose(world.loss)
    world.loss = null
  }
  const isEngine = path => path.endsWith('.wasm')
  /** Files that were written while they were here. Not the pages: they change, and are too small to matter. */
  const writtenOver = []
  /** Files of which a whole download has ended since they were last deleted. */
  const cameWhole = new Set()
  let isFreeing = false
  /** Chromium gives the room of a deleted file back only once nobody holds an answer with it that hasn't been read. */
  const handedOut = []
  const cache = {
    match: async request => {
      mayLose()
      const answer = stored.get(pathOf(request))?.clone()
      if (answer) handedOut.push({path: pathOf(request), answer})
      return works(answer)
    },
    // As the real one: nothing is kept of a download that breaks off.
    put: async (request, response) => {
      const [body, headers] = [await response.arrayBuffer(), new Headers(response.headers)]
      await works()
      const isAnother = path => isEngine(path) && path !== pathOf(request)
      const hasNoRoom = world.fitsOneEngine && isEngine(pathOf(request)) && (isFreeing || [...stored.keys()].some(isAnother) || handedOut.some(({path, answer}) => isAnother(path) && !stored.has(path) && !answer.bodyUsed))
      if (hasNoRoom) await turns(world.noticesAfter) // so long the browser takes to find out
      if (hasNoRoom || (world.isFullFor && pathOf(request).includes(world.isFullFor))) throw world.trouble ?? new DOMException('the device is full', 'QuotaExceededError')
      // Somebody may be reading it, and that ends WebKit's process for the storage.
      if (/^\/(assets\/|start\.js)/.test(pathOf(request)) && await stored.get(pathOf(request))?.clone().text().catch(() => '')) writtenOver.push(pathOf(request))
      if (body.byteLength > SHORT) cameWhole.add(pathOf(request))
      stored.set(pathOf(request), new Response(body, {headers}))
      if (world.isWritingSlow) await turns(2) // it's there before anybody hears of it
    },
    keys: async request => {
      if (world.isListingSlow) await turns(20)
      return works([...stored.keys()].filter(path => !request || path === pathOf(request)).map(path => ({url: `https://achat.example${path}`})))
    },
    delete: async request => {
      // As if another tab still held it for a while.
      if (world.isFreeingSlow && isEngine(pathOf(request)) && stored.has(pathOf(request))) {
        isFreeing = true
        void turns(20).then(() => { isFreeing = false })
      }
      if (stored.has(pathOf(request))) cameWhole.delete(pathOf(request))
      return works(stored.delete(pathOf(request)))
    },
  }
  const network = async request => {
    // Where it had got to when it was asked: a deploy doesn't change an answer that's on its way.
    const {version: servedVersion, engine: servedEngine, urgent} = world
    if (pathOf(request) === '/start.js') {
      if (!world.isOnline) throw new TypeError('offline')
      if (world.helpFate === 'hangs') return never()
      if (world.helpFate === 'takes long') await turns(20)
      if (world.helpFate === 'is an error') return new Response('sorry', {status: 503})
      if (world.helpFate?.startsWith('is a page')) return new Response('<html>Welcome', {headers: {'content-type': 'text/html'}})
      return new Response(`help ${servedVersion}`, {headers: {'content-type': 'text/javascript'}})
    }
    engineOf.set(servedVersion, servedEngine)
    const fate = world.fate.shift() ?? 'works'
    world.asked?.(pathOf(request))
    if (!world.isOnline || fate === 'fails') throw new TypeError('offline')
    if (fate === 'hangs') return never()
    if (fate.startsWith('crawls')) await turns(12)
    if (fate === 'takes very long') await turns(80)
    if (world.isWifiPage) return new Response('Welcome', {headers: {'content-type': 'text/html'}})
    if (world.hasTrouble) return new Response('sorry', {status: 503})
    const path = pathOf(request)
    if (fate === 'in pieces') return new Response(new ReadableStream({start: body => { world.send = piece => (piece ? body.enqueue(new TextEncoder().encode(piece)) : body.close()) }}), {headers: {'content-type': 'application/wasm'}})
    const inTwo = (text, then) => new ReadableStream({start: body => {
      body.enqueue(new TextEncoder().encode(text.slice(0, SHORT)))
      then(body, () => { body.enqueue(new TextEncoder().encode(text.slice(SHORT))); body.close(); cameWhole.add(path) })
    }})
    const cut = body => body.error(new TypeError('cut'))
    const bodies = {
      'breaks off': text => inTwo(text, cut),
      'crawls and breaks off': text => inTwo(text, cut),
      'stalls': text => inTwo(text, (_, end) => void turns(45).then(end)),
      'stalls and breaks off': text => inTwo(text, body => void turns(45).then(() => cut(body))),
      // Without an error, so nobody can tell.
      'ends short': text => inTwo(text, body => body.close()),
      'stalls and ends short': text => inTwo(text, body => void turns(45).then(() => body.close())),
    }
    const answer = (text, type, headers = {}) => {
      if (!bodies[fate]) cameWhole.add(path)
      return new Response(bodies[fate]?.(text) ?? text, {headers: {...headers, 'content-type': type}})
    }
    if (path === '/version.txt') return answer('abc', 'text/plain')
    const parts = [...partsOf(servedVersion, servedEngine), ...searchOf(servedVersion)]
    if (path.startsWith('/assets/search-')) await turns(world.searchTakes)
    if (world.refuses === path) return new Response('<html>error code: 1027</html>', {status: 429, headers: {'content-type': 'text/html'}}) // our Worker had too many requests, and only the engine goes through it
    if (path !== '/' && (!parts.includes(path) || world.lacks === path)) return new Response('nothing', {status: 404, headers: {'content-type': 'text/plain'}}) // a deploy took it away
    return parts.includes(path) ? answer(path.includes('index') ? `${path} import("./emoji-${servedVersion}.js") "./worker-${servedVersion}.js"` : path, 'text/javascript') : answer(`page ${servedVersion} ${servedEngine} <script type="module" crossorigin src="${parts[0]}"></script> <meta name="engine" content="e${servedEngine}"> <meta name="older-engines" content="${olderThan(servedEngine, urgent)}"> ${parts.join(' ')}`, 'text/html; charset=utf-8', {'Content-Security-Policy': `the rules of ${servedVersion}`})
  }
  const start = () => {
    const listeners = {}
    const self = {addEventListener: (type, listener) => (listeners[type] = listener), location: {origin: 'https://achat.example'}, clients: {matchAll: async () => [{postMessage: news => {
      told.push(news)
      world.hear?.(news)
    }}]}}
    // Long enough for all that isn't slow. A look at whether anything still comes is longer than what's very slow.
    const wait = (act, ms) => void turns(ms < 10_000 ? 8 : TURNS_PER_LOOK).then(act)
    /** The browser can stop it at any time: then nothing that it asked for comes any more. After `world.stopsAfter` more questions. */
    let isStopped = false
    const alive = act => (...given) => {
      isStopped ||= world.stopsAfter !== undefined && world.stopsAfter-- <= 0
      return isStopped ? never() : act(...given)
    }
    const itsCache = Object.fromEntries(Object.entries(cache).map(([name, act]) => [name, alive(act)]))
    new Function('self', 'caches', 'fetch', 'importScripts', 'setTimeout', 'Date', readFileSync('public/sw.js', 'utf8'))(self, {open: async () => works(itsCache)}, alive(network), () => {}, wait, {now: () => world.now + (turned - began) * TURN_MS, parse: Date.parse})
    return listeners
  }
  /** What its pages have heard. */
  const told = []
  let worker = start()
  const end = () => {
    world.stopsAfter = undefined
    worker = start()
  }
  const answerTo = (path, mode = 'cors', patience = 40) => {
    let answer
    /** As in a browser: once nothing holds the event any more, it's over. */
    let holds = 1
    const hold = promise => {
      if (!holds) {
        world.heldTooLate = true
        throw new DOMException('The event is over', 'InvalidStateError')
      }
      holds++
      const letGo = () => { holds-- }
      promise.then(letGo, letGo)
    }
    worker.fetch({request: {method: 'GET', url: `https://achat.example${path}`, mode}, respondWith: promise => hold(answer = promise), waitUntil: hold})
    holds--
    // Somebody gives up on what never comes.
    return Promise.race([answer, turns(patience).then(() => { throw new Error('it hangs') })])
  }
  const ask = async (path, mode) => (await answerTo(path, mode)).text()
  /** What the page says once the engine runs. */
  const sayStarted = (version, engine = engineOf.get(version) ?? world.engine) => {
    const waits = []
    worker.message({data: {started: `/assets/index-${version}.js`, engine: `e${engine}`}, waitUntil: promise => waits.push(promise)})
    return Promise.all(waits)
  }
  /** What the page and the engine's worker ask for, one after the other. Null unless all of it came and fits together.
   *  With `stopsAfter`, the browser stops the worker after so many of the questions that it asks once achat runs. */
  const open = async ({stopsAfter} = {}) => {
    expect(writtenOver, 'written although it was here').toEqual([])
    world.now += 5000 // it takes a while to close it and come back
    try {
      const [, version, engine] = /^page (\d+) (\d+)/.exec(await ask('/', 'navigate')) ?? []
      if (!version) return null
      for (const part of partsOf(version, engine)) if (!(await ask(part)).startsWith(part)) return null
      if (stopsAfter === undefined) void sayStarted(version, engine)
      else {
        await turns(100) // what else it's at
        world.stopsAfter = stopsAfter
        void sayStarted(version, engine)
        await turns(100)
        end()
      }
      return Number(version)
    } catch {
      return null
    }
  }
  /** Parts of the page that's kept which aren't here. */
  const lacks = async () => ((await stored.get('/')?.clone().text())?.match(/\/assets\/[^"\s]+/g) ?? []).filter(path => !stored.has(path))
  /** Files that are here only in part, although all of it has come. */
  const cutShort = async () => (await Promise.all([...cameWhole].map(async path => (await stored.get(path)?.clone().text())?.length <= SHORT && path))).filter(Boolean)
  const sayTo = data => new Promise(resolve => worker.message({data, waitUntil: promise => resolve(promise)}))
  return {world, open, ask, answerTo, stored, lacks, lose, sayStarted, sayTo, told, end, writtenOver, cutShort}
}

const fate = fc.oneof({weight: 5, arbitrary: fc.constant('works')}, {weight: 4, arbitrary: fc.constantFrom('fails', 'hangs', 'crawls', 'breaks off')})
const acts = fc.constantFrom('open', 'open', 'open', 'deploy', 'deploy an engine', 'deploy an urgent engine', 'open offline', 'open with trouble at the server', 'open with broken storage', 'look at another page', 'end the worker')
const fates = fc.array(fate, {maxLength: 8})
const step = fc.record({act: acts, fate: fates})

fuzz('opens with a connection, with what’s new or while a new engine is on its way with what was, and in any trouble as long as it has opened before', 150, fc.asyncProperty(fc.array(step, {maxLength: 20, size: 'max'}), async steps => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, open, ask, end, stored} = setUp()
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
        if (act !== 'deploy an engine') world.urgent = world.engine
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
    const kept = Number(/^page \d+ (\d+)/.exec(await stored.get('/')?.clone().text())?.[1])
    const mayStay = kept < world.engine && kept >= world.urgent && !stored.has(`/assets/sable_wasm_bg-${world.engine}.wasm`)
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
        expect([engines.get(version) < world.engine, engines.get(version) < world.urgent, awaited === world.version]).toEqual([true, false, false])
        awaited = world.version
      }
    }
    // Not when something went wrong with a version that is new here: its page came, but its parts can't.
    else if (act !== 'open' && hasOpened) expect(version, act).not.toBeNull()
    // Whatever becomes of its page, there's the one that's kept. And while that may stay, nothing depends on the new one's parts.
    else if (hasOpened && (fate[0] !== 'works' || mayStay)) expect(version, `${act} ${fate}`).not.toBeNull()
    await turns(30) // what it goes on keeping
    hasOpened ||= act === 'open' && version !== null && fate.every(each => each === 'works')
    if (act === 'open with broken storage') awaited = null
  }
  vi.restoreAllMocks()
}))

/** So many questions `settle` asks before it knows which of the two that run and that's kept is newer. */
const BEFORE_IT_KNOWS = 6

const turnsOut = fc.record({
  act: fc.constantFrom('open', 'open', 'open', 'open', 'open offline', 'reload past us', 'deploy', 'deploy an engine', 'deploy an engine', 'take back', 'take back'),
  isFull: mostly.map(works => !works), dropsAfter: mostly.map(works => !works), keepsNewest: fc.boolean(), isSlow: fc.boolean(),
})
fuzz('opens what’s out at the second start, and without a connection no older engine than ran last unless it came after that, also when versions are taken back and come again', 400, fc.asyncProperty(fc.array(turnsOut, {maxLength: 14, size: 'max'}), async steps => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, open, sayStarted, sayTo, stored} = setUp()
  const engines = new Map([[1, 1]])
  let live = [1]
  let ran = null
  /** What was out since then. */
  let since = [1]
  /** Since the last deploy, one after the other. */
  let starts = 0
  /** Those that didn't fit aren't tried again for a day. */
  const didNotFit = new Set()
  for (const {act, isFull, dropsAfter, keepsNewest, isSlow} of steps) {
    if (act.startsWith('deploy') || act === 'take back') {
      if (act === 'take back') {
        if (live.length < 2) continue
        // The one before, and next time this one again.
        live = [...live.slice(0, -2), live.at(-1), live.at(-2)]
      } else {
        live.push(engines.size + 1)
        engines.set(live.at(-1), act === 'deploy' ? world.engine : Math.max(...engines.values()) + 1)
      }
      Object.assign(world, {version: live.at(-1), engine: engines.get(live.at(-1))})
      since.push(world.version)
      starts = 0
      if (keepsNewest) await sayTo('keep-newest').catch(() => {})
      await turns(40)
      continue
    }
    Object.assign(world, {isOnline: act !== 'open offline', isFullFor: isFull ? `worker-${world.version}` : null, fate: act === 'open' && isSlow ? ['crawls'] : []})
    const out = world.version
    if (isFull) didNotFit.add(out)
    let version = out
    if (act === 'reload past us') {
      // If the kept one hasn't run yet and nobody answers, the worker can't know which of the two is newer (decision 8).
      const kept = Number(/^page (\d+)/.exec(await stored.get('/')?.clone().text())?.[1])
      world.isOnline = !dropsAfter || kept !== ran
      await sayStarted(out, engines.get(out)).catch(() => {})
    } else version = await open()
    if (act === 'open offline' && version !== null && ran !== null) expect(engines.get(version) >= engines.get(ran) || since.includes(version), `${version} after ${ran}`).toBe(true)
    starts = act === 'open' ? starts + 1 : 0
    if (starts > 1 && !didNotFit.has(out)) expect(version, 'at the second start').toBe(out)
    if (version !== null) [ran, since] = [version, [out]]
    await turns(60)
    Object.assign(world, {isOnline: true, isFullFor: null, fate: []})
  }
  vi.restoreAllMocks()
}))

fuzz('has the newest version in the end on a device with room for one engine, and until then opens without a connection what it could before', 300, fc.asyncProperty(fc.boolean(), fc.array(fc.record({
  act: fc.constantFrom('open', 'open', 'open', 'open offline', 'keep the newest', 'deploy', 'deploy an engine', 'a new engine takes over', 'take the engine back', 'take the engine back', 'ten days pass', 'end the worker', 'a tab from before starts', 'a note from before'),
  stopsAfter: fc.option(fc.integer({min: BEFORE_IT_KNOWS, max: 50}), {freq: 3, nil: undefined}),
  /** Which version or engine, and how old the note is. */
  which: fc.nat(20), hours: fc.nat(40),
  /** Without a connection, right after a start. */
  andAgain: fc.boolean(),
  /** The page, and its parts. */
  slow: fc.array(fc.constantFrom('works', 'works', 'crawls'), {maxLength: 4}),
  searchTakes: fc.constantFrom(0, 0, 15, 35, 70),
}), {maxLength: 14, size: 'max'}), async (isFreeingSlow, steps) => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, open, sayTo, sayStarted, stored, end} = setUp()
  Object.assign(world, {fitsOneEngine: true, isFreeingSlow})
  /** The newest engine there has been, and those that have been live, one after the other. */
  let newest = 1
  const engines = [1]
  /** By version. */
  const engineOf = new Map([[1, 1]])
  /** The version. */
  let ran = 1
  /** Once a newer engine has run, no older one opens any more, and it can be the next start that keeps the newer one. */
  let mayBeNone = false
  const start = async (isOnline = true, slow = [], searchTakes = 0, stopsAfter = undefined) => {
    Object.assign(world, {isOnline, searchTakes, fate: isOnline ? [...slow] : []})
    const version = await open({stopsAfter})
    await turns(40 + searchTakes) // while a part is still on its way, it can take one more start
    Object.assign(world, {isOnline: true, fate: []})
    if (isOnline) {
      mayBeNone = stopsAfter !== undefined || (searchTakes > 0 && (mayBeNone || engineOf.get(version) > engineOf.get(ran)))
      ran = version
    } else if (version !== null) expect(version > ran || engineOf.get(version) >= engineOf.get(ran), `${version} after ${ran}: an older engine opens only if it came back`).toBe(true)
    return version
  }
  await start()
  for (const {act, andAgain, slow, searchTakes, stopsAfter, which, hours} of steps) {
    const isNewEngine = act === 'deploy an engine' || act === 'a new engine takes over'
    if (act === 'deploy' || isNewEngine) world.version++
    if (isNewEngine) engines.push(world.engine = ++newest)
    if (act === 'take the engine back' && engines.length > 1) {
      engines.pop()
      Object.assign(world, {version: world.version + 1, engine: engines.at(-1)})
    }
    engineOf.set(world.version, world.engine)
    if (act === 'ten days pass' || act === 'a new engine takes over') world.now += 11 * DAY
    if (act === 'end the worker') end()
    if (act === 'a new engine takes over') expect(await start()).not.toBeNull()
    if (act === 'keep the newest') await sayTo('keep-newest').catch(() => {}).then(() => turns(40))
    if (act === 'a tab from before starts') {
      const version = 1 + which % world.version
      void sayStarted(version, engineOf.get(version)).catch(() => {})
      await turns(40)
      // It went past us, and what's noted as the newest can still need the other engine.
      mayBeNone ||= engineOf.get(version) !== engineOf.get(ran)
      ran = version
    }
    if (act === 'a note from before') stored.set('/no-room', new Response(JSON.stringify({[`/assets/sable_wasm_bg-${1 + which % newest}.wasm`]: world.now - hours * 60 * 60_000})))
    if (act === 'open') expect(await start(true, slow, searchTakes, stopsAfter)).not.toBeNull()
    if (act === 'open offline' || (act === 'open' && andAgain)) expect(await start(false) !== null || mayBeNone || isFreeingSlow).toBe(true)
    expect([...stored.keys()].filter(path => path.endsWith('.wasm')).length).toBeLessThanOrEqual(1)
  }
  world.urgent = world.engine
  // While another tab holds the engine before, there's no room yet, and it takes one more.
  for (let i = 0; i < (isFreeingSlow ? 3 : 2); i++) expect(await start()).toBe(world.version)
  expect(await start(false)).toBe(world.version)
  vi.restoreAllMocks()
}))

const loss = fc.record({how: fc.constantFrom('the cache', 'an entry', 'a body', 'a body', 'what’s in one', 'all bodies'), which: fc.nat(20), after: fc.oneof(fc.constant(0), fc.nat(40))})
/** With the pauses, a download can end long after another one of the same part began. */
const visits = fc.array(fc.record({
  act: fc.constantFrom('open', 'open', 'open', 'open', 'deploy', 'deploy an engine', 'take back', 'lose the page', 'a newer one runs'),
  fate: fc.array(fc.oneof({weight: 3, arbitrary: fc.constant('works')}, {weight: 2, arbitrary: fc.constantFrom('stalls', 'crawls and breaks off', 'stalls and breaks off', 'crawls', 'ends short', 'stalls and ends short')}), {maxLength: 5}),
  pause: fc.nat(60),
}), {maxLength: 8, size: 'max'})

const keepsEveryPart = async steps => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, open, stored, lacks, sayStarted, writtenOver, cutShort} = setUp()
  world.isWritingSlow = true
  const engines = [1]
  for (const {act, fate, pause} of steps) {
    if (act === 'take back') [world.version, world.engine] = [Math.max(1, world.version - 1), engines[Math.max(0, world.version - 2)]]
    else if (act.startsWith('deploy')) {
      engines.push(act === 'deploy' ? world.engine : Math.max(...engines) + 1)
      Object.assign(world, {version: engines.length, engine: engines.at(-1)})
    } else if (act === 'lose the page') stored.delete('/')
    // In a tab that was loaded past the service worker.
    else if (act === 'a newer one runs') void sayStarted(engines.length, engines.at(-1)).catch(() => {})
    if (act !== 'open') {
      await turns(act === 'a newer one runs' ? pause : 0)
      expect(await lacks()).toEqual([])
      continue
    }
    world.fate = [...fate]
    await open()
    await turns(pause)
    expect(await lacks()).toEqual([])
  }
  await turns(100)
  expect(await lacks(), 'once everything has ended').toEqual([])
  expect(await cutShort(), 'here only in part').toEqual([])
  expect(writtenOver, 'written although it was here').toEqual([])
  vi.restoreAllMocks()
}
fuzz('keeps every part of the version that’s kept, however its downloads overlap', 400, fc.asyncProperty(visits, keepsEveryPart))
it('keeps a part that was written just before the download that took over is answered', () => keepsEveryPart([
  {act: 'open', fate: [], pause: 3}, {act: 'deploy an engine'}, {act: 'open', fate: ['works', 'crawls and breaks off'], pause: 10}, {act: 'open', fate: [], pause: 0},
]))

it('deletes nothing of a version that has been kept while a newer one broke off', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, open, ask, sayStarted, lacks, stored} = setUp()
  world.searchTakes = 20
  await ask('/', 'navigate')
  await turns(10)
  Object.assign(world, {version: 2, fate: ['works', 'works', 'stalls and breaks off']})
  // Somebody reloads past the service worker.
  const settled = sayStarted(2)
  await turns(10)
  world.isOnline = false
  await settled
  expect([/^page 1/.test(await stored.get('/').clone().text()), await lacks(), await open()]).toEqual([true, [], 1])
  vi.restoreAllMocks()
})

it('deletes nothing of a version that has been kept while a newer one turned out not to fit', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, open, ask, sayStarted, lacks, stored} = setUp()
  world.searchTakes = 20
  await ask('/', 'navigate')
  await turns(10)
  Object.assign(world, {version: 2, isFullFor: 'worker-2'})
  const settled = sayStarted(2)
  await turns(10)
  await settled
  world.isOnline = false
  expect([/^page 1/.test(await stored.get('/').clone().text()), await lacks(), await open()]).toEqual([true, [], 1])
  vi.restoreAllMocks()
})

it('keeps no older engine after a newer one ran, when the connection goes while the older one is still being kept', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, open, ask, sayStarted} = setUp()
  world.searchTakes = 60
  const older = sayStarted(1) // on the very first visit, so the page didn't come through here
  await turns(15)
  Object.assign(world, {version: 2, engine: 2})
  // In another tab.
  await ask('/', 'navigate')
  for (const part of ['index-2.js', 'worker-2.js', 'sable_wasm_bg-2.wasm']) await ask(`/assets/${part}`)
  const newer = sayStarted(2)
  await turns(5)
  world.isOnline = false
  await Promise.all([older, newer])
  await turns(100)
  expect(await open()).toBe(2)
  vi.restoreAllMocks()
})

it('loads the engine no third time when it can’t be stored for another reason than a full device', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, open} = setUp()
  Object.assign(world, {isFullFor: 'wasm', trouble: new Error('the storage is broken'), asked: vi.fn()})
  await open()
  await turns(100)
  expect(world.asked.mock.calls.filter(([path]) => path.endsWith('.wasm')).length).toBe(2)
  vi.restoreAllMocks()
})

it('names no part that isn’t here, also when one is empty', async () => {
  const {world, ask, stored, lacks} = setUp()
  world.fate = ['works', 'works', 'works', 'in pieces']
  await ask('/', 'navigate')
  await turns(10)
  world.send(null)
  await turns(30)
  expect([stored.has('/'), await lacks()]).toEqual([true, []])
})

it('leaves the engine alone that came while achat was in the background, though it asked for it again on coming back', async () => {
  const {world, open, stored, writtenOver} = setUp()
  world.fate = ['works', 'works', 'works', 'stalls']
  const first = open()
  await turns(20)
  world.fate = ['works', 'stalls']
  await open()
  await first
  await turns(100)
  expect([stored.has('/assets/sable_wasm_bg-1.wasm'), writtenOver]).toEqual([true, []])
})

it.each([['stalls and ends short', 'stalls'], ['stalls', 'stalls and ends short']])('has all of the engine once one of two downloads brought it, though the other one ended short: %s, %s', async (one, other) => {
  const {world, open, writtenOver} = setUp()
  world.fate = ['works', 'works', 'works', one]
  const first = open()
  await turns(20)
  world.fate = ['works', other]
  await open()
  await first
  await turns(100)
  world.isOnline = false
  expect([await open(), writtenOver]).toEqual([1, []])
})

fuzz('opens with a connection at the latest at the second start, whatever the browser has lost of what was kept', 150, fc.asyncProperty(fc.array(fc.record({act: acts, fate: fates, loss: fc.option(loss), fullFor: fc.option(fc.constantFrom('wasm', 'worker', 'index', 'newest', 'before'), {freq: 3})}), {maxLength: 12, size: 'max'}), loss, async (steps, last) => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, open, end, lose, sayTo} = setUp()
  for (const {act, fate, loss, fullFor} of steps) {
    world.isFullFor = fullFor
    if (loss) world.loss = {...loss}
    if (act.startsWith('deploy')) {
      world.version++
      if (act !== 'deploy') world.engine++
      if (act === 'deploy an urgent engine') world.urgent = world.engine
    } else if (act === 'end the worker') end()
    else if (act === 'look at another page') {
      sayTo('keep-newest').catch(() => {}) // it may never end
      await turns(30)
    }
    else {
      Object.assign(world, {isOnline: act !== 'open offline', hasTrouble: act === 'open with trouble at the server', isStorageBroken: act === 'open with broken storage', fate: act === 'open' ? [...fate] : []})
      await open()
      await turns(30)
    }
  }
  Object.assign(world, {isOnline: true, hasTrouble: false, isStorageBroken: false, isFullFor: null, fate: [], loss: null})
  lose(last)
  await open()
  await turns(30)
  expect(await open(), 'the second start').not.toBeNull()
  await turns(30)
  await open()
  await turns(100) // what's still on its way from earlier
  world.isOnline = false
  expect(await open(), 'without a connection, once it’s all here again').not.toBeNull()
  vi.restoreAllMocks()
}))

describe('when the browser has lost something of what was kept', () => {
  const ENGINE = '/assets/sable_wasm_bg-1.wasm'
  const begin = async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const phone = setUp()
    expect(await phone.open()).toBe(1)
    await turns(30)
    return phone
  }
  afterEach(() => { vi.restoreAllMocks() })

  it.each(['a body', 'what’s in one'])('never answers with a page that lost %s', async how => {
    const phone = await begin()
    phone.lose({how, path: '/'})
    phone.world.fate = ['crawls']
    expect(await phone.open()).toBe(1)
    await turns(30)
    phone.world.isOnline = false
    expect(await phone.open(), 'it’s here again').toBe(1)
  })

  it('loads a broken part anew, also one that only a running achat asks for', async () => {
    const phone = await begin()
    phone.lose({how: 'a body', path: ENGINE})
    phone.end() // it has looked at each part during this visit
    await expect(phone.ask(ENGINE)).rejects.toThrow()
    await turns(10)
    phone.world.isOnline = false
    expect(await phone.ask(ENGINE)).toBe(ENGINE)
  })

  it('loads broken parts anew, also if there once was no room for them', async () => {
    const phone = await begin()
    const parts = ['/assets/index-1.js', '/assets/worker-1.js', ENGINE]
    phone.stored.set('/no-room', new Response(JSON.stringify(Object.fromEntries(parts.map(path => [path, phone.world.now])))))
    for (const path of parts) phone.lose({how: 'a body', path})
    await phone.open()
    await turns(30)
    expect(await phone.open()).toBe(1)
  })

  it('keeps a part whose download ended after all, though the one that took over breaks off', async () => {
    const phone = await begin()
    phone.stored.delete(ENGINE)
    phone.world.fate = ['stalls', 'crawls and breaks off']
    void phone.ask(ENGINE).catch(() => {})
    await turns(38)
    phone.world.now += 5000
    phone.world.fate.unshift('works') // the page
    await phone.ask('/', 'navigate')
    await turns(60)
    expect(phone.world.fate, 'both were asked for').toEqual([])
    phone.world.isOnline = false
    expect(await phone.open()).toBe(1)
  })

  it('doesn’t hand out the broken part any more while the new one is on its way', async () => {
    const phone = await begin()
    phone.lose({how: 'a body', path: ENGINE})
    phone.end() // it has looked at each part during this visit
    phone.world.fate = ['in pieces']
    await expect(phone.ask(ENGINE)).rejects.toThrow()
    await turns(10)
    const engine = phone.ask(ENGINE)
    await turns(5)
    phone.world.send('all of it')
    phone.world.send(null)
    expect(await engine).toBe('all of it')
  })

  it('leaves a part alone that the service worker before this one stored during the download', async () => {
    const phone = await begin()
    phone.stored.delete(ENGINE)
    phone.world.fate = ['in pieces']
    const engine = phone.ask(ENGINE)
    await turns(5)
    phone.stored.set(ENGINE, new Response(ENGINE))
    phone.world.send(ENGINE)
    phone.world.send(null)
    await engine
    await turns(10)
    expect(phone.writtenOver).toEqual([])
  })

  it('knows that a part isn’t here when it had to go for a longer one that couldn’t be stored', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const {world, ask, stored, sayStarted, lacks} = setUp()
    world.fate = ['works', 'works', 'works', 'in pieces']
    await ask('/', 'navigate')
    await turns(10)
    stored.set(ENGINE, new Response('short'))
    Object.assign(world, {isFullFor: 'wasm', trouble: new Error('the storage is broken')})
    world.send(ENGINE)
    world.send(null)
    await turns(10)
    expect(stored.has(ENGINE)).toBe(false)
    world.isFullFor = null
    await sayStarted(1)
    expect([stored.has('/'), await lacks()]).toEqual([true, []])
  })

  it.each(['an entry', 'a body'])('opens the new version at once if the one before has lost %s', async how => {
    for (const fate of [[], ['crawls']]) {
      const phone = await begin()
      phone.lose({how, path: '/assets/worker-1.js'})
      Object.assign(phone.world, {version: 2, engine: fate.length ? 1 : 2, fate})
      expect(await phone.open(), `${fate}`).toBe(2)
    }
  })

  it('goes on with the version before if what has come of the new engine is broken', async () => {
    const phone = await begin()
    Object.assign(phone.world, {version: 2, engine: 2})
    phone.stored.set('/assets/sable_wasm_bg-2.wasm', new Response(''))
    expect(await phone.open()).toBe(1)
    await turns(30)
    expect(await phone.open()).toBe(2)
  })

  it('goes on with the version before while only the new engine is refused, and keeps nothing of that', async () => {
    const phone = await begin()
    const engines = () => [...phone.stored.keys()].filter(path => path.endsWith('.wasm'))
    Object.assign(phone.world, {version: 2, engine: 2, refuses: '/assets/sable_wasm_bg-2.wasm'})
    for (let start = 0; start < 2; start++) {
      expect(await phone.open()).toBe(1)
      await turns(30)
      expect(engines()).toEqual(['/assets/sable_wasm_bg-1.wasm'])
    }
    phone.world.refuses = null
    expect(await phone.open()).toBe(1)
    await turns(30)
    expect(await phone.open()).toBe(2)
  })

  it('still deletes what only older versions used', async () => {
    const phone = await begin()
    for (const path of ['/assets/emoji-1.js', '/assets/index-0.js']) phone.stored.set(path, new Response('old'))
    phone.lose({how: 'a body', path: '/assets/emoji-1.js'})
    await phone.open()
    await turns(30)
    expect(phone.stored.has('/assets/index-0.js')).toBe(false)
  })
})

it('gets a new version onto a phone that is always slow', async () => {
  const {world, open} = setUp()
  expect(await open()).toBe(1)
  await turns(30) // what it keeps, after reading all of it once
  for (let deploy = 2; deploy < 5; deploy++) {
    Object.assign(world, {version: deploy, engine: deploy, fate: ['crawls']})
    expect(await open(), 'the one before, meanwhile').toBe(deploy - 1)
    await turns(40)
    world.fate = ['crawls']
    expect(await open()).toBe(deploy)
  }
})

it('gets the version before back onto a phone that is always slow when an engine was taken back, and the next engine too', async () => {
  const {world, open} = setUp()
  Object.assign(world, {version: 2, engine: 2})
  expect(await open()).toBe(2)
  await turns(30)
  for (const [version, engine] of [[3, 1], [4, 3]]) {
    Object.assign(world, {version, engine, fate: ['crawls']})
    await open()
    await turns(60)
    world.fate = ['crawls']
    expect(await open(), 'at the second start').toBe(version)
    await turns(60)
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

describe('has what says that achat didn’t start, public/start.js,', () => {
  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks() })
  /** As a page does that doesn't start. */
  const help = ({ask}) => ask('/start.js').catch(() => null)

  /** One that has it from the server, where there's another by now. */
  const phoneWithHelp = async () => {
    const phone = setUp()
    expect(await help(phone)).toBe('help 1')
    await turns(10)
    phone.world.version = 2
    return phone
  }

  it('always from the server while there’s a connection, and without one as it was last', async () => {
    const phone = await phoneWithHelp()
    expect(await help(phone)).toBe('help 2')
    await turns(10)
    const kept = phone.stored.get('/start.js')
    await help(phone)
    await turns(10)
    expect(phone.stored.get('/start.js'), 'or there’d be a moment without it at each start').toBe(kept)
    phone.world.isOnline = false
    expect(await help(phone)).toBe('help 2')
  })
  it.each(['hangs', 'is a page for signing in to a wifi', 'is an error'])('as it was last when what the server says %s', async helpFate => {
    const phone = await phoneWithHelp()
    phone.world.helpFate = helpFate
    expect(await help(phone)).toBe('help 1')
    await turns(10)
    Object.assign(phone.world, {helpFate: null, isOnline: false})
    expect(await help(phone)).toBe('help 1')
  })
  it('and keeps a new one that takes long, although the page has the last one by then', async () => {
    const phone = await phoneWithHelp()
    phone.world.helpFate = 'takes long'
    expect(await help(phone)).toBe('help 1')
    await turns(40)
    expect(phone.world.heldTooLate, 'or the browser can stop it while it’s being kept').toBeUndefined()
    phone.world.isOnline = false
    expect(await help(phone)).toBe('help 2')
  })
  it('and waits for none that never comes, or no newer service worker could take over', async () => {
    const phone = setUp()
    phone.world.helpFate = 'hangs'
    await expect(phone.answerTo('/start.js', 'cors', QUIET_TURNS)).rejects.toThrow('Nothing has come')
  })
  it('never written over while somebody may be reading it, when two pages ask for a new one', async () => {
    for (let later = 0; later < 60; later++) {
      const phone = await phoneWithHelp()
      const first = help(phone)
      for (let i = 0; i < later; i++) await null
      expect(await Promise.all([first, help(phone)])).toEqual(['help 2', 'help 2'])
      await turns(10)
      expect(phone.writtenOver).toEqual([])
    }
  })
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

it('keeps a version from before engines were named, which doesn’t say its own either', async () => {
  const {world, open, ask, stored, sayTo} = setUp()
  await ask('/', 'navigate')
  await turns(30)
  const page = (await stored.get('/').clone().text()).replace(/<meta name="(engine|older-engines)"[^>]*>/g, '')
  stored.set('/', new Response(page))
  stored.set('/newest', new Response(page.replaceAll('index-1', 'index-2')))
  world.isOnline = false
  await sayTo({started: '/assets/index-1.js'})
  expect(await open()).toBe(1)
})

describe('keeps a new version that came whole while the one before was starting', () => {
  it('when that one doesn’t name its engine, as those before this was added', async () => {
    const {world, ask, open, stored, sayTo} = setUp()
    await ask('/', 'navigate')
    await turns(30)
    for (const path of ['/', '/newest']) stored.set(path, new Response((await stored.get(path).clone().text()).replace(/<meta name="(engine|older-engines)"[^>]*>/g, '')))
    Object.assign(world, {version: 2, engine: 2, fate: ['crawls']})
    expect(await ask('/', 'navigate'), 'it’s slow').toMatch(/^page 1/)
    await turns(60)
    world.isOnline = false
    stored.delete('/before') // the service worker of that time didn't note it
    await sayTo({started: '/assets/index-1.js'}).catch(() => {})
    expect(await open()).toBe(2)
  })

  it('when yet a newer one is on its way', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const {world, ask, open, sayStarted, sayTo} = setUp()
    expect(await open()).toBe(1)
    await turns(30)
    Object.assign(world, {version: 2, engine: 2, fate: ['crawls']})
    expect(await ask('/', 'navigate'), 'it’s slow').toMatch(/^page 1/)
    await turns(60)
    Object.assign(world, {version: 3, engine: 3, fate: ['works', 'fails', 'fails', 'fails']})
    await sayTo('keep-newest')
    world.isOnline = false
    await sayStarted(1).catch(() => {})
    expect(await open()).toBe(2)
    vi.restoreAllMocks()
  })

  it('when two came', async () => {
    const {world, ask, open, sayStarted, sayTo} = setUp()
    expect(await open()).toBe(1)
    await turns(30)
    Object.assign(world, {version: 2, engine: 2, fate: ['crawls']})
    expect(await ask('/', 'navigate'), 'it’s slow').toMatch(/^page 1/)
    await turns(60)
    Object.assign(world, {version: 3, engine: 3})
    await sayTo('keep-newest')
    world.isOnline = false
    await sayStarted(1).catch(() => {})
    expect(await open()).toBe(3)
  })

  it.each(['once', 'twice'])('when that one’s engine was taken back, and the new page came %s', async times => {
    const {world, ask, open, sayStarted, sayTo} = setUp()
    Object.assign(world, {version: 2, engine: 2})
    expect(await open()).toBe(2)
    await turns(30)
    Object.assign(world, {version: 3, engine: 1, fate: ['crawls']})
    expect(await ask('/', 'navigate'), 'it’s slow').toMatch(/^page 2/)
    await turns(60)
    if (times === 'twice') await sayTo('keep-newest')
    world.isOnline = false
    await sayStarted(2).catch(() => {})
    expect(await open()).toBe(3)
  })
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

it('deletes nothing of a version that’s still being kept, although yet a newer one is known', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, open, ask, sayStarted} = setUp()
  expect(await open()).toBe(1)
  await turns(30)
  Object.assign(world, {version: 2, fate: ['works', 'works', 'crawls']})
  await ask('/', 'navigate')
  await turns(4)
  Object.assign(world, {version: 3, fate: ['works', 'fails', 'fails']})
  await ask('/', 'navigate')
  await turns(3)
  await sayStarted(1)
  await turns(60)
  world.isOnline = false
  expect(await open()).toBe(2)
  vi.restoreAllMocks()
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
    Object.assign(world, {isOnline: true, isFullFor: null, now: world.now + DAY})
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
  await sayStarted(1, 1)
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
  Object.assign(world, {version: 2, engine: 2, urgent: 2, fate: ['works', 'works', 'fails', 'works', 'works', 'fails']})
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
    phone.stored.set('/', new Response((await phone.stored.get('/').clone().text()).replace('older-engines" content="', 'older-engines" content="e1=2099-01-01 '), {headers: {'content-type': 'text/html'}}))
    if (why === 'it’s urgent') phone.world.urgent = 2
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
      expect([phone.told, await isKept(phone)]).toEqual([[...isFullFor ? ['no-room'] : [], {here: '/assets/index-2.js'}], !isFullFor])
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
      const isOffered = phone.told.some(news => news.here)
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

  it('lets an engine that had to stop stay stopped when another one comes after the urgent one', async () => {
    const phone = await begin(['works', 'works', 'works', 'fails', 'fails'])
    phone.world.urgent = 2
    expect(await phone.open(), 'it can’t be reached').toBeNull()
    await turns(30)
    Object.assign(phone.world, {version: 3, engine: 3, fate: []})
    expect(await phone.open()).toBe(3)
  })

  it('stops each engine on its own day, also when every download breaks off and new engines keep coming', async () => {
    const phone = await begin()
    const seen = []
    for (let engine = 2; engine < 12; engine++) {
      Object.assign(phone.world, {version: engine, engine, fate: ['works', 'works', 'works', 'breaks off']})
      seen.push([new Date(phone.world.now).toISOString().slice(0, 10), await phone.open()])
      await turns(30)
      phone.world.now += 3 * DAY
    }
    expect(seen.filter(([day, version]) => version === 1 && day >= '2027-01-11')).toEqual([])
    expect(seen.filter(([, version]) => version === 1).length).toBeGreaterThan(2)
  })

  it('gives the version before the rules of the server’s page, not the ones it was kept with', async () => {
    const phone = await begin()
    phone.stored.set('/', new Response(await phone.stored.get('/').clone().text(), {headers: {'Content-Security-Policy': 'whatever an extension likes'}}))
    const answer = await phone.answerTo('/', 'navigate')
    expect([await answer.clone().text(), answer.headers.get('Content-Security-Policy')]).toEqual([expect.stringMatching(/^page 1/), 'the rules of 2'])
  })

  it('opens the version before when the new page breaks off', async () => {
    const phone = await begin(['breaks off'])
    expect(await phone.open()).toBe(1)
  })

  it('asks once for an engine that stays silent for a while during its first visit', async () => {
    const phone = await begin(['works', 'works', 'works', 'in pieces'])
    phone.world.urgent = 2
    const asked = []
    phone.world.asked = path => path.includes('wasm') && asked.push(path)
    void phone.ask('/', 'navigate')
    await turns(10)
    phone.world.now += 10_000
    const engine = phone.ask('/assets/sable_wasm_bg-2.wasm')
    await turns(5)
    phone.world.send('all of it')
    phone.world.send(null)
    expect([await engine, asked.length]).toEqual(['all of it', 1])
  })

  it('asks a full device once a day, and says so once', async () => {
    const phone = await begin()
    phone.world.isFullFor = 'wasm'
    const asked = []
    phone.world.asked = path => path.includes('wasm') && asked.push(path)
    for (let i = 0; i < 10; i++) {
      await phone.sayTo('keep-newest')
      if (i % 3 === 2) phone.end()
      expect(await phone.open()).toBe(1)
      await turns(30)
    }
    expect([asked.length, phone.told]).toEqual([1, ['no-room']])
    // Now somebody has to wait for it each time, because it can't be kept.
    phone.world.urgent = 2
    for (let i = 0; i < 3; i++) expect(await phone.open()).toBe(2)
    await turns(30)
    expect(phone.told).toEqual(['no-room'])
    asked.length = phone.world.urgent = 0
    phone.world.isFullFor = null
    phone.world.now += DAY
    await phone.sayTo('keep-newest')
    expect([asked.length, await isKept(phone)]).toEqual([1, true])
  })

  describe('with room for one engine only', () => {
    const enginesOn = ({stored}) => [...stored.keys()].filter(path => path.endsWith('.wasm'))
    const beginFull = async () => {
      const phone = await begin()
      phone.world.fitsOneEngine = true
      expect(await phone.open(), 'the one before may go on').toBe(1)
      await turns(30)
      return phone
    }

    it('doesn’t load it again for each release that has the same engine', async () => {
      const phone = await beginFull()
      const asked = []
      phone.world.asked = path => path.includes('wasm') && asked.push(path)
      for (let i = 0; i < 4; i++) {
        phone.world.version++
        for (let j = 0; j < 2; j++) {
          await phone.open()
          await turns(30)
        }
      }
      expect(asked).toEqual([])
    })

    it('puts the new one in its place once that runs, on the same day, and says only once that there was no room', async () => {
      const phone = await beginFull()
      phone.world.urgent = 2
      expect(await phone.open()).toBe(2)
      await turns(30)
      expect([enginesOn(phone), await isKept(phone)]).toEqual([['/assets/sable_wasm_bg-2.wasm'], true])
      expect(phone.told.filter(news => news === 'no-room')).toHaveLength(1)
      phone.world.isOnline = false
      expect(await phone.open()).toBe(2)
    })

    it.each(['goes on', 'is ended'])('at the start after that at the latest, if another tab holds the one before for a while, and the worker %s', async what => {
      const phone = await beginFull()
      Object.assign(phone.world, {urgent: 2, isFreeingSlow: true})
      for (let i = 0; i < 2; i++) {
        expect(await phone.open()).toBe(2)
        await turns(30)
        if (what === 'is ended') phone.end()
      }
      expect([enginesOn(phone), await isKept(phone)]).toEqual([['/assets/sable_wasm_bg-2.wasm'], true])
    })

    it('also when nothing leads to the one before any more', async () => {
      const phone = await beginFull()
      phone.stored.delete('/')
      phone.end()
      expect(await phone.open()).toBe(2)
      await turns(30)
      expect([enginesOn(phone), await isKept(phone)]).toEqual([['/assets/sable_wasm_bg-2.wasm'], true])
    })

    it('loads one that doesn’t fit even then no more than a page asks for it, until a day has passed', async () => {
      const phone = await beginFull()
      Object.assign(phone.world, {urgent: 2, isFullFor: 'wasm'})
      const asked = []
      phone.world.asked = path => path.includes('wasm') && asked.push(path)
      const askedAtStart = []
      for (let i = 0; i < 3; i++) {
        expect(await phone.open()).toBe(2)
        await turns(30)
        askedAtStart.push(asked.splice(0).length)
      }
      expect(askedAtStart).toEqual([2, 1, 1])
      expect(phone.told.filter(news => news === 'no-room')).toHaveLength(1)
    })

    it('deletes nothing that a version on its way here counts on, although yet another is out by now', async () => {
      const phone = await begin()
      phone.stored.delete('/')
      Object.assign(phone.world, {version: 3, fate: ['works', 'works', 'takes very long']})
      await phone.ask('/', 'navigate')
      await turns(10)
      expect(phone.stored.has('/assets/index-3.js')).toBe(true)
      Object.assign(phone.world, {version: 4, fate: ['works', 'hangs', 'hangs']}) // the engine is the same
      void phone.sayTo('keep-newest')
      await turns(10)
      void phone.sayStarted(2)
      await turns(120)
      expect(await phone.stored.get('/').clone().text()).toMatch(/^page 3/)
      expect(await phone.lacks()).toEqual([])
    })

    it('deletes nothing of the version that runs when it’s another that’s kept next', async () => {
      const phone = await begin()
      Object.assign(phone.world, {urgent: 2, isFullFor: 'wasm'})
      for (const path of ['/', '/assets/index-2.js', '/assets/worker-2.js']) await phone.ask(path, path === '/' ? 'navigate' : 'cors')
      phone.world.version = 3
      await phone.sayTo('keep-newest').catch(() => {}) // another tab has asked
      await phone.sayStarted(2)
      await turns(40)
      expect([...phone.stored.keys()]).toEqual(expect.arrayContaining(['/assets/index-2.js', '/assets/worker-2.js']))
    })

    it('keeps no version without the parts that it has deleted, when the new one is taken back', async () => {
      const phone = await begin()
      phone.world.fate = ['works', 'works', 'works', 'breaks off']
      expect(await phone.open()).toBe(1)
      await turns(30)
      phone.world.fate = ['fails', 'fails']
      await phone.sayStarted(2).catch(() => {}) // in another tab
      await turns(40)
      Object.assign(phone.world, {version: 1, engine: 1, fate: []})
      await phone.sayStarted(1)
      await turns(40)
      expect(await phone.lacks()).toEqual([])
    })

    it('goes on keeping versions after a page that never came to its end', async () => {
      const phone = await begin()
      for (const path of ['/', '/newest']) phone.stored.delete(path)
      Object.assign(phone.world, {engine: 1, fate: ['works', 'in pieces']})
      void phone.sayStarted(1)
      await turns(60)
      expect(await phone.open()).toBe(2)
      await turns(100)
      phone.world.isOnline = false
      expect(await phone.open()).toBe(2)
    })

    it('keeps the new one also when it runs before the browser has noticed that there’s no room for it', async () => {
      const phone = setUp()
      phone.world.fitsOneEngine = true
      const start = async () => {
        const version = await phone.open()
        await turns(40)
        return version
      }
      expect(await start()).toBe(1)
      phone.world.now += 11 * DAY // the one before may not go on
      Object.assign(phone.world, {version: 2, engine: 2})
      expect(await start()).toBe(2)
      Object.assign(phone.world, {version: 3, engine: 3, fate: ['works', 'works', 'works', 'crawls'], noticesAfter: 1})
      expect(await start()).toBe(3)
      phone.world.isOnline = false
      expect(await phone.open()).toBe(3)
    })

    it('puts the engine before in its place again once the new one is taken back', async () => {
      const phone = await beginFull()
      phone.world.urgent = 2
      expect(await phone.open()).toBe(2)
      await turns(30)
      Object.assign(phone.world, {version: 3, engine: 1, urgent: 0})
      expect(await phone.open()).toBe(3)
      await turns(30)
      expect(enginesOn(phone)).toEqual(['/assets/sable_wasm_bg-1.wasm'])
      phone.world.isOnline = false
      expect(await phone.open(), 'not the one that was taken back').toBe(3)
    })

    it('keeps the one that was taken back until the one before can come, and has it at the next start', async () => {
      const phone = await beginFull()
      phone.world.urgent = 2
      expect(await phone.open()).toBe(2)
      await turns(30)
      Object.assign(phone.world, {version: 3, engine: 1, urgent: 0, searchTakes: 60})
      expect(await phone.open()).toBe(3)
      await turns(100)
      phone.world.isOnline = false
      expect(await phone.open(), 'rather than none').toBe(2)
      phone.world.isOnline = true
      expect(await phone.open()).toBe(3)
      await turns(100)
      phone.world.isOnline = false
      expect(await phone.open()).toBe(3)
    })

    it('puts the one before in its place also if it’s only a small part that has no room', async () => {
      const phone = await begin()
      Object.assign(phone.world, {urgent: 2, searchTakes: 0})
      expect(await phone.open()).toBe(2)
      await turns(30)
      Object.assign(phone.world, {version: 3, engine: 1, urgent: 0, isFullFor: 'search-3'})
      expect(await phone.open()).toBe(3)
      await turns(30)
      expect(phone.stored.has('/assets/sable_wasm_bg-2.wasm')).toBe(false)
    })

    it('leaves a newer one alone when the note is an old one, and the engine is here', async () => {
      const phone = await beginFull()
      phone.world.urgent = 2
      expect(await phone.open()).toBe(2)
      await turns(30)
      Object.assign(phone.world, {version: 3, engine: 3, urgent: 3, fitsOneEngine: false})
      expect(await phone.open()).toBe(3)
      await turns(30)
      phone.stored.set('/assets/sable_wasm_bg-2.wasm', new Response('/assets/sable_wasm_bg-2.wasm'))
      Object.assign(phone.world, {version: 4, engine: 2, urgent: 0, lacks: '/assets/search-4.js', searchTakes: 0})
      expect(await phone.open()).toBe(4)
      await turns(30)
      phone.world.isOnline = false
      expect(await phone.open()).toBe(3)
    })

    it('leaves a newer one alone that hasn’t run yet, when an older one starts in another tab', async () => {
      const phone = await begin()
      phone.world.urgent = 2
      expect(await phone.open()).toBe(2)
      await turns(30)
      Object.assign(phone.world, {version: 3, engine: 3, fitsOneEngine: true})
      expect(await phone.open()).toBe(2)
      await turns(30)
      await phone.sayStarted(1, 1).catch(() => {})
      phone.world.isOnline = false
      expect(await phone.open()).toBe(2)
    })

    it('keeps the one that was taken back, if it’s for another reason that the one before can’t be kept', async () => {
      const phone = await begin()
      phone.world.urgent = 2
      expect(await phone.open()).toBe(2)
      await turns(30)
      Object.assign(phone.world, {version: 3, engine: 1, urgent: 0, isFullFor: 'wasm', trouble: new DOMException('something else', 'UnknownError')})
      expect(await phone.open()).toBe(3)
      await turns(30)
      phone.world.isOnline = false
      expect(await phone.open(), 'rather than none').toBe(2)
    })

    it('lets no older engine open after a newer one ran, wherever the browser stops the worker once that has looked which of the two is kept', async () => {
      const opened = []
      for (let questions = 0; questions < 45; questions++) {
        const phone = await beginFull()
        phone.world.urgent = 2
        for (const path of ['/', '/assets/index-2.js', '/assets/worker-2.js', '/assets/sable_wasm_bg-2.wasm']) await phone.ask(path, path === '/' ? 'navigate' : 'cors')
        await turns(30)
        phone.world.stopsAfter = questions
        void phone.sayStarted(2)
        await turns(60)
        phone.end()
        phone.world.isOnline = false
        opened.push(await phone.open())
      }
      expect(opened.slice(BEFORE_IT_KNOWS)).not.toContain(1)
    })

    it('deletes nothing for a page that isn’t achat, such as that of a hotel’s wifi', async () => {
      const phone = await beginFull()
      phone.world.isWifiPage = true
      await phone.sayStarted(3, 3).catch(() => {})
      await turns(30)
      expect(enginesOn(phone)).toEqual(['/assets/sable_wasm_bg-1.wasm'])
    })
  })

  it('keeps the new version also when there’s no room to note the one before', async () => {
    const phone = await begin()
    phone.world.isFullFor = 'before'
    await phone.sayTo('keep-newest')
    expect(await isKept(phone)).toBe(true)
  })

  it('tries again at the next start when the engine couldn’t be written for another reason than a full device', async () => {
    const phone = await begin()
    Object.assign(phone.world, {isFullFor: 'wasm', trouble: new DOMException('something else', 'UnknownError')})
    expect(await phone.open()).toBe(1)
    await turns(30)
    phone.world.isFullFor = null
    await phone.open()
    await turns(30)
    expect([phone.told.includes('no-room'), await isKept(phone)]).toEqual([false, true])
  })

  it('never opens the older engine after the newer one ran, also if yet another version came before that was noted', async () => {
    const phone = await begin()
    phone.world.urgent = 2
    phone.world.isFullFor = 'wasm'
    for (const path of ['/', '/assets/index-2.js', '/assets/worker-2.js', '/assets/sable_wasm_bg-2.wasm']) await phone.ask(path, path === '/' ? 'navigate' : 'cors')
    await turns(30)
    Object.assign(phone.world, {version: 3, isFullFor: null})
    await phone.sayTo('keep-newest').catch(() => {}) // another tab has asked
    phone.stored.set('/', new Response(`page 1 1 <meta name="engine" content="e1">`))
    await phone.sayStarted(2)
    phone.world.isOnline = false
    expect(await phone.open()).not.toBe(1)
  })

  it.each(['the connection drops', 'the page breaks off', 'yet another version comes'])('never opens the older engine after somebody reloaded past the service worker into the newer one, and %s', async then => {
    const phone = await begin()
    if (then === 'the connection drops') phone.world.isOnline = false
    else if (then === 'the page breaks off') phone.world.fate = ['breaks off', 'fails']
    else Object.assign(phone.world, {version: 3, engine: 3})
    await phone.sayStarted(2, 2).catch(() => {})
    expect(await phone.open()).not.toBe(1)
  })

  it('asks once for a part that the server doesn’t have yet, although a page answers that one is missing by asking for the newest', async () => {
    const phone = await begin()
    const asked = []
    Object.assign(phone.world, {lacks: '/assets/sable_wasm_bg-2.wasm', asked: path => path.includes('wasm') && asked.push(path)})
    phone.world.hear = news => news === 'part-missing' && asked.length < 10 && void phone.sayTo('keep-newest')
    void phone.sayTo('keep-newest')
    await turns(200)
    expect(asked).toHaveLength(1)
    phone.world.lacks = null
    await phone.sayTo('keep-newest')
    expect(await isKept(phone)).toBe(true)
  })

  it('still says that a part is missing when a page asks for it, also if what’s here of it is broken', async () => {
    const phone = await begin()
    const part = '/assets/worker-1.js'
    phone.lose({how: 'a body', path: part})
    phone.end() // it has looked at each part during this visit
    await phone.ask(part).catch(() => {})
    await turns(10)
    expect(phone.told).toEqual(['part-missing'])
    await phone.ask(part)
    await turns(10)
    expect(phone.told).toEqual(['part-missing', 'part-missing'])
  })

  describe('never opens the older engine once the newer one runs again after it was taken back', () => {
    const takenBack = async () => {
      const phone = await begin()
      await phone.sayTo('keep-newest')
      expect(await phone.open()).toBe(2)
      await turns(30)
      Object.assign(phone.world, {version: 3, engine: 1})
      return phone
    }
    /** Somebody reloads past the service worker into it, and it can't be kept. */
    const reloadInto2 = async (phone, isOnline) => {
      Object.assign(phone.world, {version: 2, engine: 2, isFullFor: 'worker-2', isOnline})
      await phone.sayStarted(2).catch(() => {})
      phone.world.isOnline = false
    }

    it('and the one in between never ran', async () => {
      const phone = await takenBack()
      await phone.sayTo('keep-newest')
      await reloadInto2(phone, true)
      expect(await phone.open()).not.toBe(3)
    })

    it.each(['before', 'after'])('and the one in between started %s all of it was here, and nobody answers any more', async when => {
      const phone = await takenBack()
      if (when === 'before') phone.world.fate = ['works', 'takes very long']
      await phone.ask('/', 'navigate')
      if (when === 'after') await turns(30)
      await phone.sayStarted(3)
      await turns(120)
      await reloadInto2(phone, false)
      expect(await phone.open()).toBeNull()
    })

    it('and the one in between started when yet another one was on its way', async () => {
      const phone = await takenBack()
      await phone.sayTo('keep-newest')
      Object.assign(phone.world, {version: 4, fate: ['works', 'fails', 'fails', 'fails']})
      await phone.sayTo('keep-newest')
      await phone.sayStarted(3).catch(() => {})
      await reloadInto2(phone, false)
      expect(await phone.open()).toBeNull()
    })
  })

  it('keeps the version that took this one’s place, also when an answer with this one comes late', async () => {
    const phone = await begin()
    await phone.sayTo('keep-newest')
    expect(await phone.open()).toBe(2)
    await turns(30)
    phone.world.fate = ['takes very long']
    void phone.ask('/', 'navigate').catch(() => {})
    Object.assign(phone.world, {version: 3, engine: 1})
    await phone.sayTo('keep-newest')
    await turns(100)
    await phone.sayStarted(2)
    phone.world.isOnline = false
    expect(await phone.open()).toBe(3)
  })

  it('doesn’t keep an older engine that has come only after the newer one runs', async () => {
    const phone = setUp()
    phone.world.fate = ['works', 'crawls', 'crawls', 'crawls']
    await phone.ask('/', 'navigate')
    await turns(6)
    Object.assign(phone.world, {version: 2, engine: 2, isFullFor: 'worker-2'})
    // Somebody reloads past the service worker.
    await phone.sayStarted(2).catch(() => {})
    await turns(40)
    phone.world.isOnline = false
    expect(await phone.open()).toBeNull()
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

it('opens no older engine without a connection when the browser stops the worker while that asks the server which version runs', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, open, ask, sayStarted, sayTo, end} = setUp()
  await open()
  await turns(60)
  Object.assign(world, {version: 2, engine: 2, urgent: 2, fate: ['works', 'hangs', 'hangs', 'hangs']})
  await ask('/', 'navigate')
  // Another tab notes a third version before the second has said that it runs.
  Object.assign(world, {version: 3, fate: ['works', 'hangs', 'hangs', 'hangs']})
  void sayTo('keep-newest')
  await turns(20)
  world.fate = ['hangs']
  void sayStarted(2, 2)
  await turns(QUIET_TURNS)
  end()
  world.isOnline = false
  expect(await open()).toBeNull()
})

fuzz('brings a file that’s asked for again in the same visit, whatever became of the downloads before', 150, fc.asyncProperty(fc.array(fc.record({
  act: fc.constantFrom('a file', 'a file', 'a file', 'the page', 'started', 'keep the newest'), which: fc.nat(2), pause: fc.oneof(fc.nat(20), fc.integer({min: 100, max: 180})),
  fate: fc.array(fc.constantFrom('works', 'works', 'hangs', 'hangs', 'stalls', 'takes very long', 'breaks off'), {maxLength: 4}),
}), {maxLength: 8, size: 'max'}), fc.boolean(), async (steps, isWritingSlow) => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {world, answerTo, sayStarted, sayTo, lacks, writtenOver, cutShort} = setUp()
  world.isWritingSlow = isWritingSlow
  const parts = ['/assets/index-1.js', '/assets/worker-1.js', '/assets/sable_wasm_bg-1.wasm']
  const read = (path, mode) => answerTo(path, mode).then(answer => answer.text())
  for (const {act, which, pause, fate} of steps) {
    world.fate = [...fate]
    if (act === 'a file') void read(parts[which]).catch(() => {})
    else if (act === 'the page') void read('/', 'navigate').catch(() => {})
    else void (act === 'started' ? sayStarted(1, 1) : sayTo('keep-newest')).catch(() => {})
    await turns(pause)
    expect(await lacks()).toEqual([])
  }
  world.fate = []
  await turns(100) // the last piece of whatever still comes
  await turns(QUIET_TURNS)
  for (const part of parts) expect(await read(part)).toContain(part)
  await turns(60)
  expect([await lacks(), await cutShort(), writtenOver]).toEqual([[], [], []])
  vi.restoreAllMocks()
}))
