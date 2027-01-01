// @vitest-environment node
// public/sw/kept.js, as a page and a service worker run it, each for itself: two sets that share only the databases and the caches.
import {readFileSync} from 'node:fs'
import {IDBFactory} from 'fake-indexeddb'
import {afterEach, beforeEach, expect, it, onTestFinished, vi} from 'vitest'

const OLD = 'achat-room-names-v1'
let device
beforeEach(() => { device = {indexedDB: new IDBFactory(), stored: new Map()} })
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const never = () => new Promise(() => {})
const cachesOf = ({stored}) => ({
  has: async name => stored.has(name), delete: async name => stored.delete(name),
  open: async name => {
    if (!stored.has(name)) stored.set(name, new Map())
    const all = stored.get(name)
    return {match: async path => all.get(path)?.clone(), put: async (path, value) => void all.set(path, value), delete: async path => all.delete(path), keys: async () => [...all.keys()].map(path => ({url: `https://achat.example${path}`}))}
  },
})
const start = (over = {}) => {
  const self = {}
  new Function('self', 'indexedDB', 'caches', readFileSync('public/sw/kept.js', 'utf8'))(self, {databases: () => device.indexedDB.databases(), open: (...given) => device.indexedDB.open(...given), deleteDatabase: name => device.indexedDB.deleteDatabase(name), ...over.indexedDB}, {...cachesOf(device), ...over.caches})
  return self.keptForNotifications
}
const json = async (place, path) => (await (await place).match(path))?.json()
/** What's in the database, by path. Null if there's none. */
const left = async () => {
  if (!(await device.indexedDB.databases()).length) return null
  const opening = device.indexedDB.open('kept-for-notifications')
  await new Promise(resolve => { opening.onsuccess = resolve })
  const asked = opening.result.transaction('kept').objectStore('kept').getAllKeys()
  await new Promise(resolve => { asked.onsuccess = resolve })
  opening.result.close()
  return asked.result
}

it('shows each side what the other has written, whichever was there first', async () => {
  const [page, worker] = [start(), start()]
  await (await page.make()).put('/show', Response.json({show: 'message'}))
  expect(await json(worker.open(), '/show')).toEqual({show: 'message'})
  await (await worker.open()).put('/pushes', Response.json([1]))
  expect(await json(page.make(), '/pushes')).toEqual([1])
  await (await page.make()).put('/show', Response.json({show: 'name'}))
  expect(await json(worker.open(), '/show')).toEqual({show: 'name'})
  expect(await (await page.make()).keys()).toEqual(['/pushes', '/show'])
  await (await page.make()).delete('/pushes')
  expect(await json(worker.open(), '/pushes')).toBeUndefined()
})

const before = async all => {
  const old = await cachesOf(device).open(OLD)
  for (const [path, value] of Object.entries(all)) await old.put(path, Response.json(value))
}
/** Only what limits the wait is fake: the databases go on, and get their time in between. */
const wait = async (ms, ...asked) => {
  let done
  void Promise.allSettled(asked).then(all => { done = all })
  for (let past = 0; past <= ms; past += 100) {
    for (let turn = 0; turn < 20 && !done; turn++) await new Promise(resolve => setImmediate(resolve))
    if (done) return done
    await vi.advanceTimersByTimeAsync(100)
  }
  throw new Error('It takes longer than it may.')
}
const useFakeTimers = () => vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
/** Databases of which each transaction first goes through `change`. */
const changed = change => ({open: (...given) => {
  const opening = device.indexedDB.open(...given)
  opening.addEventListener('success', () => {
    const database = opening.result
    const begin = database.transaction.bind(database)
    database.transaction = (...asked) => change(begin(...asked), database)
  })
  return opening
}})

it('takes over what a version before has left, which goes once the rooms are written anew', async () => {
  await before({'/show': {show: 'name'}, '/rooms': {a: {}}, '/texts': [1]})
  expect(await json(start().open(), '/rooms'), 'a new service worker beside an old page').toEqual({a: {}})
  const place = await start().make()
  expect(await Promise.all(['/show', '/rooms', '/texts'].map(path => json(place, path)))).toEqual([{show: 'name'}, {a: {}}, [1]])
  await place.put('/show', Response.json({show: 'message'}))
  expect(await start().known(), 'a look at the rooms may have failed before').toEqual([{chosen: {show: 'message'}, rooms: {a: {}}}, {chosen: {show: 'name'}, rooms: {a: {}}}])
  await place.put('/rooms', Response.json({}))
  expect(device.stored.size).toBe(0)
  expect(await start().known()).toEqual([{chosen: {show: 'message'}, rooms: {}}])
})

it('takes over all or nothing, and the rest at the next start', async () => {
  await before({'/show': {show: 'name'}, '/rooms': {a: {}}})
  const real = cachesOf(device)
  const open = async name => {
    const cache = await real.open(name)
    return {...cache, match: async path => { if (path === '/rooms') throw new Error('The browser gave up.'); return cache.match(path) }}
  }
  await expect(start({caches: {open}}).make()).rejects.toThrow('gave up')
  expect(await json(start().open(), '/show')).toBeUndefined()
  expect(await start().known(), 'what’s there goes on counting').toEqual([{chosen: {show: 'name'}, rooms: {a: {}}}])
  const place = await start().make()
  expect(await Promise.all(['/show', '/rooms'].map(path => json(place, path)))).toEqual([{show: 'name'}, {a: {}}])
})

/** A start that has read both of what a version before has left, and hasn't written it yet. */
const heldUp = async () => {
  let [asked, go] = [0]
  const held = new Promise(resolve => { go = resolve })
  const making = start({caches: {open: async name => {
    const cache = await cachesOf(device).open(name)
    return {...cache, match: async path => {
      const found = await cache.match(path)
      asked++
      await held
      return found
    }}
  }}}).make()
  await vi.waitFor(() => expect(asked).toBe(2))
  return [making, go]
}

it('puts nothing old over what’s new, also if it was read before that', async () => {
  await before({'/show': {show: 'message'}, '/texts': [1]})
  const [slow, go] = await heldUp()
  const quick = await start().make()
  await quick.put('/show', Response.json({show: 'nothing'}))
  await quick.delete('/texts')
  go()
  expect(await json(slow, '/show')).toEqual({show: 'nothing'})
  expect(await json(slow, '/texts')).toBeUndefined()
})

it('brings nothing of the last login back if somebody signs out while it’s taken over', async () => {
  await before({'/show': {show: 'message'}, '/rooms': {a: {}}})
  const [slow, go] = await heldUp()
  await start().forget()
  await start().make() // the next login
  go()
  await expect(slow).rejects.toThrow()
  expect(await start().known()).toEqual([])
})

it('ends what this page has begun when it signs out, also while that makes the database', async () => {
  for (const isFirst of [true, false]) {
    const page = start()
    if (!isFirst) await (await page.make()).put('/show', Response.json(1))
    const writing = expect(page.make().then(place => place.put('/show', Response.json('the last login')))).rejects.toThrow('signed out')
    await page.forget()
    await writing
    expect(await left(), 'no mark either').toEqual([])
  }
})

it('knows of what a version before has written since', async () => {
  await (await start().make()).put('/show', Response.json({show: 'message'}))
  await before({'/show': {show: 'nothing'}, '/rooms': {a: {}}})
  expect(await start().known()).toEqual([{chosen: {show: 'message'}, rooms: {}}, {chosen: {show: 'nothing'}, rooms: {a: {}}}])
  await start().make()
  expect(device.stored.size, 'nobody has chosen anew').toBe(1)
})

it('tells that nothing is there from that it can’t be read', async () => {
  expect(await start().known()).toEqual([])
  const has = () => Promise.reject(new Error('The browser gave up.'))
  await expect(start({caches: {has}}).known()).rejects.toThrow('gave up')
  await (await start().make()).put('/show', Response.json({show: 'name'}))
  expect(await start({caches: {has}}).known(), 'the cache has nothing to say any more').toEqual([{chosen: {show: 'name'}, rooms: {}}])
  await before({'/show': {show: 'nothing'}})
  await expect(start({caches: {open: has}}).known(), 'a version before has said something, and nobody knows what').rejects.toThrow('gave up')
  await expect(start({indexedDB: changed(transaction => {
    transaction.abort()
    return transaction
  })}).known()).rejects.toThrow()
})

it('leaves nothing after signing out, and whoever still has it brings nothing back', async () => {
  const [page, worker] = [start(), start()]
  await (await page.make()).put('/show', Response.json(1))
  await cachesOf(device).open(OLD)
  const [mine, theirs] = [await page.make(), await worker.open()]
  await page.forget()
  expect([await left(), device.stored.size]).toEqual([[], 0])
  await expect(mine.put('/rooms', Response.json(1))).rejects.toThrow()
  await expect(theirs.put('/pushes', Response.json(1))).rejects.toThrow()
  await (await worker.open()).put('/pushes', Response.json(1))
  expect(await json(worker.open(), '/show')).toBeUndefined()
  expect(await left()).toEqual([])
  await (await page.make()).put('/show', Response.json('the next login'))
  expect(await json(worker.open(), '/show')).toBe('the next login')
  for (const one of [mine, theirs]) {
    await expect(one.put('/show', Response.json('the last login'))).rejects.toThrow()
    await expect(one.match('/show')).rejects.toThrow()
    await expect(one.delete('/show')).rejects.toThrow()
  }
  expect(await json(worker.open(), '/show')).toBe('the next login')
})

const FAILS = () => { throw new Error('The browser gave up.') }
it.each([['fails', FAILS], ['never answers', never]])('forgets the rest at signing out if one step %s', async (_, instead) => {
  useFakeTimers()
  vi.stubGlobal('document', {}) // a page waits longer for all else
  const asDatabase = instead === FAILS ? FAILS : () => ({})
  for (const [over, expected] of [[{caches: {delete: async () => instead()}}, [[], 1]], [{indexedDB: {open: asDatabase}}, [null, 0]]]) {
    await (await start().make()).put('/show', Response.json(1))
    await before({'/show': 1})
    const place = await start().open()
    const page = start(over)
    page.make().catch(() => {}) // which may hang, too
    await wait(6000, page.forget())
    expect([await left(), device.stored.size]).toEqual(expected)
    await expect(place.match('/show'), 'who still has it').rejects.toThrow('signed out')
  }
})

it('says so if signing out leaves something, and holds up nobody with a deletion where emptying is enough', async () => {
  useFakeTimers()
  vi.stubGlobal('document', {})
  await (await start().make()).put('/show', Response.json(1))
  const deleteDatabase = vi.fn(() => ({}))
  const [{reason}] = await wait(6000, start({indexedDB: {deleteDatabase, open: () => ({})}}).forget())
  expect(reason).toBeDefined()
  deleteDatabase.mockClear()
  await start({indexedDB: {deleteDatabase}}).forget()
  expect([deleteDatabase.mock.calls, await left(), await start().known()]).toEqual([[], [], []])
  await (await start().make()).put('/show', Response.json('the next login'))
  expect(await json(start().open(), '/show')).toBe('the next login')
})

it('lets nothing of what a version before has left count after signing out, also if it’s still there', async () => {
  await before({'/show': {show: 'message'}, '/rooms': {a: {name: 'Lake'}}})
  await (await start().make()).put('/show', Response.json({show: 'message'}))
  await start({caches: {delete: async () => FAILS()}}).forget().catch(() => {})
  expect([await left(), device.stored.size]).toEqual([[], 1])
  expect([await start().known(), await json(start().open(), '/rooms')]).toEqual([[], undefined])
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const failing = await start({caches: {delete: async () => FAILS()}}).make()
  expect([await failing.keys(), warn.mock.calls.length]).toEqual([[], 1])
  warn.mockRestore()
  await start().forget()
  await before({'/show': {show: 'message'}})
  const place = await start().make()
  expect([await place.keys(), device.stored.size]).toEqual([[], 0])
})

it('empties it also if it’s asked twice at once, as signing out does', async () => {
  await (await start().make()).put('/show', Response.json(1))
  const [deleteDatabase, held] = [vi.fn(name => device.indexedDB.deleteDatabase(name)), []]
  const page = start({indexedDB: {deleteDatabase, open: (...given) => {
    const opening = {}
    held.push(() => {
      const real = device.indexedDB.open(...given)
      real.onsuccess = () => opening.onsuccess(Object.assign(opening, {result: real.result}))
    })
    return opening
  }}})
  const first = page.forget()
  await vi.waitFor(() => expect(held).toHaveLength(1))
  const second = page.forget()
  await vi.waitFor(() => expect(held).toHaveLength(2))
  held.forEach(goOn => goOn())
  await Promise.all([first, second])
  expect([await left(), deleteDatabase.mock.calls]).toEqual([[], []])
})

it('takes nothing from the next login if it was held up', async () => {
  await (await start().make()).put('/show', Response.json('the next login'))
  await before({'/show': 'the next login'})
  // Asked before the cache goes, and once more after waiting for the database, also if that can't be emptied.
  for (const [over, may] of [[{}, []], [{caches: {delete: async () => {}}}, [true]], [{caches: {delete: async () => {}}, indexedDB: {open: FAILS}}, [true]]]) {
    const answers = [...may]
    await start(over).forget(() => answers.shift() ?? false)
    expect([await left(), device.stored.size]).toEqual([['/show', 'made'], 1])
  }
})

it('tries again what fails for a moment, but not once somebody has signed out', async () => {
  let [begun, failing] = [0, 0]
  const own = start({indexedDB: changed(transaction => {
    begun++
    if (failing-- > 0) transaction.abort()
    return transaction
  })})
  failing = 9 // for nearly half a second: on a busy computer, two sets of WebKit's processes have been at the file for a fifth of one
  const place = await own.make()
  failing = 9
  await place.put('/show', Response.json({show: 'name'}))
  failing = 9
  expect(await own.known()).toEqual([{chosen: {show: 'name'}, rooms: {}}])
  failing = 9
  await own.forget()
  expect(await left()).toEqual([])
  await expect(place.match('/show')).rejects.toThrow('signed out')
  const next = await own.make()
  await start().forget() // in another tab
  ;[begun, failing] = [0, 0]
  await expect(next.match('/show')).rejects.toThrow('signed out')
  expect(begun).toBe(1)
  ;[begun, failing] = [0, Infinity]
  await expect(own.known()).rejects.toThrow()
  expect(begun, 'it’s no use for ever').toBe(10)
})

it('holds up a notification only once if the storage is broken, and insists again once it has worked, or later', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(1000)
  onTestFinished(() => now.mockRestore())
  let [begun, isBroken] = [0, false]
  const worker = start({indexedDB: changed(transaction => {
    begun++
    if (isBroken) transaction.abort()
    return transaction
  })})
  await (await worker.make()).put('/show', Response.json('name'))
  const triesOf = async look => {
    begun = 0
    await look().catch(() => {})
    return begun
  }
  const look = () => worker.known()
  isBroken = true
  expect([await triesOf(look), await triesOf(look), await triesOf(look)]).toEqual([10, 1, 1])
  now.mockReturnValue(5000)
  expect(await triesOf(look), 'which doesn’t make the five seconds longer').toBe(1)
  now.mockReturnValue(6000)
  expect([await triesOf(look), await triesOf(look)], 'five seconds later').toEqual([10, 1])
  isBroken = false
  expect(await worker.known()).toHaveLength(1)
  isBroken = true
  expect(await triesOf(look), 'it has worked since').toBe(10)
  expect(await triesOf(() => worker.forget()), 'signing out').toBe(10)
})

it('makes no database after signing out, however long it has been trying', async () => {
  useFakeTimers()
  vi.stubGlobal('document', {})
  let isBroken = true
  const open = (...given) => {
    if (!isBroken) return device.indexedDB.open(...given)
    const opening = {}
    setTimeout(() => opening.onerror?.(), 80)
    return opening
  }
  const page = start({indexedDB: {open}})
  page.make().catch(() => {})
  await vi.advanceTimersByTimeAsync(200)
  const forgotten = page.forget()
  isBroken = false
  await wait(6000, forgotten)
  await vi.advanceTimersByTimeAsync(3000)
  expect([await left(), device.stored.size]).toEqual([null, 0])
})

it('makes nothing where nobody has signed in', async () => {
  const open = vi.fn((...given) => device.indexedDB.open(...given))
  const worker = start({indexedDB: {open}})
  expect([await json(worker.open(), '/show'), await worker.known()]).toEqual([undefined, []])
  await worker.forget()
  expect(open, 'which would make a file for a moment').not.toHaveBeenCalled()
  expect([await left(), device.stored.size]).toEqual([null, 0])
})

it('gives up on a storage that never answers, and works again with the next one', async () => {
  useFakeTimers()
  await (await start().make()).put('/show', Response.json(1))
  let hangs = true
  const worker = start({indexedDB: {open: (...given) => (hangs ? {} : device.indexedDB.open(...given))}, caches: {has: () => (hangs ? never() : false)}})
  const [first, second] = await wait(3000, json(worker.open(), '/show'), worker.known())
  expect([first.status, first.value]).toEqual(['fulfilled', undefined])
  expect(second.reason.message).toContain('doesn’t answer')
  hangs = false
  expect(await json(worker.open(), '/show')).toBe(1)
})

it('waits no longer for the browser’s cache either, at whichever step it stops', async () => {
  useFakeTimers()
  await before({'/show': {show: 'name'}})
  const old = await cachesOf(device).open(OLD)
  for (const caches of [{has: never}, {open: never}, {open: async () => ({...old, match: never})}]) {
    const [known, place] = await wait(4500, start({caches}).known(), json(start({caches}).open(), '/show').catch(() => null))
    expect([known.status, place.value ?? null]).toEqual(['rejected', null])
  }
})

it('has time for the database also if the browser’s cache never answers', async () => {
  useFakeTimers()
  await (await start().make()).put('/show', Response.json({show: 'name'}))
  const [{value}] = await wait(1000, start({caches: {has: never}}).known())
  expect(value).toEqual([{chosen: {show: 'name'}, rooms: {}}])
})

it('has written the rooms also if what was before them can’t be dropped', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const place = await start({caches: {delete: async () => { throw new Error('The browser gave up.') }}}).make()
  await place.put('/rooms', Response.json({a: {}}))
  expect([await json(place, '/rooms'), warn.mock.calls.length]).toEqual([{a: {}}, 1])
  warn.mockRestore()
})

it('writes nothing any more once it has given up, and lets go of it', async () => {
  useFakeTimers()
  await (await start().make()).put('/show', Response.json('before'))
  const opening = {}
  let hangs = false
  const place = await start({indexedDB: {open: (...given) => (hangs ? opening : device.indexedDB.open(...given))}}).open()
  hangs = true
  const [{status}] = await wait(1500, place.put('/show', Response.json('late')))
  expect(status).toBe('rejected')
  const real = device.indexedDB.open('kept-for-notifications')
  await new Promise(resolve => { real.onsuccess = resolve })
  opening.result = real.result
  opening.onsuccess()
  await vi.waitFor(() => expect(() => real.result.transaction('kept')).toThrow())
  expect(await json(start().open(), '/show')).toBe('before')
})

it('takes back what never gets done', async () => {
  useFakeTimers()
  await (await start().make()).put('/show', Response.json('before'))
  let isStuck = false
  const place = await start({indexedDB: changed(transaction => {
    // One request after the other keeps it from ending.
    const goOn = () => { transaction.objectStore('kept').get('/show').onsuccess = goOn }
    if (isStuck) goOn()
    return transaction
  })}).open()
  isStuck = true
  const [{status}] = await wait(1500, place.put('/show', Response.json('late')))
  expect(status).toBe('rejected')
  expect(await json(start().open(), '/show')).toBe('before')
})
