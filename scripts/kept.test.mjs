// @vitest-environment node
// public/sw/kept.js, as a page and a service worker run it, each for itself: two sets that share only the databases and the caches.
import {readFileSync} from 'node:fs'
import {IDBFactory} from 'fake-indexeddb'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'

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
  new Function('self', 'indexedDB', 'caches', readFileSync('public/sw/kept.js', 'utf8'))(self, {open: (...given) => device.indexedDB.open(...given), deleteDatabase: name => device.indexedDB.deleteDatabase(name), ...over.indexedDB}, {...cachesOf(device), ...over.caches})
  return self.keptForNotifications
}
const json = async (place, path) => (await (await place).match(path))?.json()
const names = async () => (await device.indexedDB.databases()).map(({name}) => name)

it('shows each side what the other has written, whichever was there first', async () => {
  const [page, worker] = [start(), start()]
  await (await page.make()).put('/show', Response.json({show: 'message'}))
  expect(await json(worker.open(), '/show')).toEqual({show: 'message'})
  await (await worker.open()).put('/pushes', Response.json([1]))
  expect(await json(page.make(), '/pushes')).toEqual([1])
  await (await page.make()).put('/show', Response.json({show: 'name'}))
  expect(await json(worker.open(), '/show')).toEqual({show: 'name'})
  expect((await (await page.make()).keys()).map(({url}) => new URL(url).pathname)).toEqual(['/pushes', '/show'])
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
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const began = await start({caches: {open}}).make()
  expect(await json(began, '/show')).toBeUndefined()
  expect(warn).toHaveBeenCalledOnce()
  warn.mockRestore()
  const place = await start().make()
  expect(await Promise.all(['/show', '/rooms'].map(path => json(place, path)))).toEqual([{show: 'name'}, {a: {}}])
})

it('puts nothing old over what’s new, also if it was read before that', async () => {
  await before({'/show': {show: 'message'}, '/texts': [1]})
  let [asked, go] = [0]
  const held = new Promise(resolve => { go = resolve })
  const slow = start({caches: {open: async name => {
    const cache = await cachesOf(device).open(name)
    return {...cache, match: async path => {
      const found = await cache.match(path)
      asked++
      await held
      return found
    }}
  }}}).make()
  await vi.waitFor(() => expect(asked).toBe(2))
  const quick = await start().make()
  await quick.put('/show', Response.json({show: 'nothing'}))
  await quick.delete('/texts')
  go()
  expect(await json(slow, '/show')).toEqual({show: 'nothing'})
  expect(await json(slow, '/texts')).toBeUndefined()
})

it('brings nothing of the last login back if somebody signs out while it’s taken over', async () => {
  await before({'/show': {show: 'message'}, '/rooms': {a: {}}})
  let [asked, go] = [0]
  const held = new Promise(resolve => { go = resolve })
  const slow = start({caches: {open: async name => {
    const cache = await cachesOf(device).open(name)
    return {...cache, match: async path => {
      const found = await cache.match(path)
      asked++
      await held
      return found
    }}
  }}}).make()
  await vi.waitFor(() => expect(asked).toBe(2))
  await start().forget()
  await start().make() // the next login
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  go()
  const place = await slow
  warn.mockRestore()
  expect(await start().known()).toEqual([])
  await expect(place.put('/show', Response.json(1))).rejects.toThrow()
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
  expect([await names(), device.stored.size]).toEqual([[], 0])
  await expect(mine.put('/rooms', Response.json(1))).rejects.toThrow()
  await expect(theirs.put('/pushes', Response.json(1))).rejects.toThrow()
  await (await worker.open()).put('/pushes', Response.json(1))
  expect(await json(worker.open(), '/show')).toBeUndefined()
  expect(await names()).toEqual([])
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
  for (const [over, left] of [[{caches: {delete: async () => instead()}}, [[], 1]], [{indexedDB: {open: asDatabase}}, [[], 0]]]) {
    await (await start().make()).put('/show', Response.json(1))
    await before({'/show': 1})
    await wait(6000, start(over).forget())
    expect([await names(), device.stored.size]).toEqual(left)
  }
})

it('empties it at signing out also if the browser doesn’t delete it, and says so if neither works', async () => {
  useFakeTimers()
  const place = await start().make()
  await place.put('/show', Response.json(1))
  const deleteDatabase = () => ({})
  const [{reason}] = await wait(6000, start({indexedDB: {deleteDatabase, open: () => ({})}}).forget())
  expect(reason).toBeDefined()
  const [{status}] = await wait(6000, start({indexedDB: {deleteDatabase}}).forget())
  expect(status).toBe('fulfilled')
  expect(await names()).toHaveLength(1)
  expect(await start().known()).toEqual([])
  await expect(place.put('/show', Response.json(1))).rejects.toThrow()
  await (await start().make()).put('/show', Response.json('the next login'))
  expect(await json(start().open(), '/show')).toBe('the next login')
})

it('takes nothing from the next login if it was held up', async () => {
  await (await start().make()).put('/show', Response.json('the next login'))
  for (const asks of [0, 1, 2]) {
    let left = asks
    await before({'/show': 'the next login'})
    await start({caches: {delete: async () => {}}}).forget(() => left-- > 0)
    expect([asks, await names()]).toEqual([asks, ['kept-for-notifications']])
  }
})

it('makes nothing where nobody has signed in', async () => {
  const worker = start()
  expect(await json(worker.open(), '/show')).toBeUndefined()
  await expect((await worker.open()).keys()).resolves.toEqual([])
  await worker.forget()
  expect([await names(), device.stored.size]).toEqual([[], 0])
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
