// @vitest-environment node
// public/sw/kept.js under a page and service workers at once, in any order, while the storage is slow or fails for a moment, an older version writes
// to the cache, and people sign out and in. Every value says whose it is, so nobody may ever find another's.
import {readFileSync} from 'node:fs'
import {IDBFactory} from 'fake-indexeddb'
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '../src/fuzz.testing.ts'

const CODE = readFileSync('public/sw/kept.js', 'utf8')
const OLD = 'achat-room-names-v1'
const SHOWS = ['nothing', 'name', 'message']
/** As in kept.js: how often it tries before it says that the storage fails. */
const TRIES = 10
/** When a look fails, those tries were at most this long ago: after giving up each look gets one for so long (ONE_TRY_MS), and both what gave up and
 *  the look may take ANSWER_MS. */
const GIVEN_UP_MS = 5000 + 2 * 1500

/** `troubles` are for each transaction in turn: how many turns of the event loop it comes late, or that it fails. */
const deviceWith = troubles => {
  let begun = 0
  let isCalm = false
  const databases = new IDBFactory()
  const stored = new Map()
  const turns = async count => { for (let i = 0; i < count; i++) await new Promise(resolve => setImmediate(resolve)) }
  const openFor = failedAt => (...given) => {
    const {late, fails} = isCalm ? {late: 0} : troubles[begun++ % troubles.length]
    const opening = {}
    void turns(late).then(() => {
      const real = databases.open(...given)
      real.onupgradeneeded = () => {
        Object.assign(opening, {result: real.result, transaction: real.transaction})
        opening.onupgradeneeded()
      }
      real.onerror = () => opening.onerror(Object.assign(opening, {error: real.error}))
      real.onsuccess = () => {
        const database = opening.result = real.result
        const begin = database.transaction.bind(database)
        database.transaction = (...asked) => {
          const transaction = begin(...asked)
          if (fails) {
            failedAt.push(Date.now())
            queueMicrotask(() => transaction.abort())
          }
          return transaction
        }
        opening.onsuccess()
      }
    })
    return opening
  }
  const cacheOf = all => ({
    match: async path => all.has(path) ? new Response(all.get(path)) : undefined, put: async (path, value) => void all.set(path, await value.text()),
    keys: async () => [...all.keys()].map(path => ({url: `https://achat.example${path}`})),
  })
  const caches = {
    has: async name => stored.has(name), delete: async name => stored.delete(name),
    open: async name => {
      if (!stored.has(name)) stored.set(name, new Map())
      return cacheOf(stored.get(name))
    },
  }
  const start = () => {
    const self = {}
    const failedAt = []
    new Function('self', 'indexedDB', 'caches', CODE)(self, {databases: () => databases.databases(), open: openFor(failedAt), deleteDatabase: name => databases.deleteDatabase(name)}, caches)
    /** Whether it can have given up, and so may say that it can't be read. Its tries for one thing can be in between those for others that work. */
    const mayFail = () => failedAt.filter(at => Date.now() - at <= GIVEN_UP_MS).length >= TRIES
    return {...self.keptForNotifications, mayFail}
  }
  /** Lets the time go on until it's done. */
  const until = async work => {
    let isDone = false
    void work.finally(() => { isDone = true }).catch(() => {})
    for (let i = 0; !isDone; i++) {
      if (i > 3000) throw new Error('It never ends')
      await turns(1)
      if (i % 10 === 9) await vi.advanceTimersByTimeAsync(10)
    }
    return work
  }
  return {start, turns, until, caches, calm: () => { isCalm = true }}
}

const trouble = fc.record({late: fc.constantFrom(0, 0, 1, 5, 20), fails: fc.nat(3).map(one => !one)})
const step = fc.record({does: fc.constantFrom('choose', 'choose', 'rooms', 'rooms', 'push', 'push', 'look', 'older', 'sign out', 'sign in', 'new worker'), show: fc.constantFrom(...SHOWS), turns: fc.constantFrom(0, 0, 1, 3, 10, 40, 150)})

fuzz('page and service worker find what’s theirs, never the last login’s, and never more than was chosen', 150, fc.asyncProperty(
  fc.array(trouble, {minLength: 1, maxLength: 12}).filter(all => all.some(({fails}) => !fails)), fc.boolean(), fc.array(step, {minLength: 1, maxLength: 20}), async (troubles, hasOld, steps) => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']})
    try {
      const {start, turns, until, caches, calm} = deviceWith(troubles)
      const page = start()
      let worker = start()
      let [login, logins] = [1, 1]
      /** Goes up with each signing in and out. */
      let changes = 0
      /** What was chosen last, and what the page has written of that. */
      let [chosen, written] = ['message', null]
      let after = Promise.resolve()
      const running = []
      const go = work => running.push(work.catch(() => {}))
      const older = async show => {
        const [whose, old] = [login, await caches.open(OLD)]
        await old.put('/show', Response.json({show, whose}))
        await old.put('/rooms', Response.json({room: {whose}}))
      }
      if (hasOld) await older(chosen)
      /** As `rememberRooms` (src/features/messagePush.ts): opened at once, and one written after the other. */
      const write = (...paths) => {
        const [whose, opened, show] = [login, page.make(), chosen]
        opened.catch(() => {})
        go(after = after.catch(() => {}).then(async () => {
          const place = await opened
          for (const path of paths) await place.put(path, Response.json(path === '/show' ? {show, whose} : {room: {whose}}))
          if (login === whose && paths.includes('/show')) written = show
        }))
      }
      const look = async () => {
        const [from, asked] = [changes, worker]
        const found = await asked.known().catch(error => { if (!asked.mayFail()) throw error })
        // It may say that it can't be read, after as many tries, or one if it has given up before, but nothing wrong. While somebody signs out or in, both can be found.
        if (!found || from !== changes) return
        for (const {chosen: {whose}, rooms} of found) expect([whose, rooms.room?.whose ?? login], 'whose it is').toEqual([login, login])
        if (login === null) expect(found).toEqual([])
      }
      for (const {does, show, turns: count} of steps) {
        if (does === 'sign out' && login !== null) {
          login = written = null
          changes++
          after = Promise.resolve() // whatever was under way goes on, and nobody waits for it
          await until(page.forget())
          await until(look())
        } else if (does === 'sign in' && login === null) {
          login = ++logins
          changes++
          write('/show', '/rooms')
        } else if (does === 'new worker') worker = start()
        else if (does === 'look') running.push(look())
        else if (does === 'push') {
          go(worker.open().then(async place => { // as `change` in public/sw/notes.js
            const whose = login
            await turns(count)
            if (await place.match('/show')) await place.put('/pushes', Response.json({whose}))
          }))
        } else if (login !== null) {
          if (does === 'older') go(older(show))
          else {
            if (does === 'choose') chosen = show
            write(...(does === 'choose' ? ['/show'] : ['/show', '/rooms']))
          }
        }
        await turns(count)
      }
      calm()
      await until(Promise.all(running))
      await until(look())
      const [known, place] = [await until(worker.known()), await until(worker.open())]
      const note = await (await until(place.match('/pushes')))?.json()
      if (note) expect(note.whose, 'whose note it is').toBe(login)
      if (login !== null && written) {
        expect(known[0].chosen.show, 'the newest choice of the page').toBe(written)
        expect(await until(start().known()), 'the same for everybody').toEqual(known)
      }
    } finally {
      vi.useRealTimers()
    }
  }))
