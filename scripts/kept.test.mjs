// @vitest-environment node
// public/sw/kept.js, as a page and a service worker run it, each for itself: two sets that share only the databases and the caches.
import {readFileSync} from 'node:fs'
import {IDBFactory} from 'fake-indexeddb'
import {beforeEach, expect, it, vi} from 'vitest'

const OLD = 'achat-room-names-v1'
let device
beforeEach(() => { device = {indexedDB: new IDBFactory(), stored: new Map()} })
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
  new Function('self', 'indexedDB', 'caches', readFileSync('public/sw/kept.js', 'utf8'))(self, over.indexedDB ?? device.indexedDB, cachesOf(device))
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

it('takes over what a version before has left, and leaves nothing there', async () => {
  const old = await cachesOf(device).open(OLD)
  for (const path of ['/show', '/rooms', '/texts']) await old.put(path, Response.json({path}))
  expect(await json(start().open(), '/rooms'), 'a new service worker beside an old page').toEqual({path: '/rooms'})
  const place = await start().make()
  expect(await Promise.all(['/show', '/rooms', '/texts'].map(path => json(place, path)))).toEqual([{path: '/show'}, {path: '/rooms'}, {path: '/texts'}])
  expect(device.stored.size).toBe(0)
})

it('puts nothing old over what’s new', async () => {
  await (await start().make()).put('/show', Response.json('new'))
  await (await cachesOf(device).open(OLD)).put('/show', Response.json('old'))
  expect(await json(start().make(), '/show')).toBe('new')
  expect(await json(start().open(), '/show')).toBe('new')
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
})

it('makes nothing where nobody has signed in', async () => {
  const worker = start()
  expect(await json(worker.open(), '/show')).toBeUndefined()
  await worker.forget()
  expect([await names(), device.stored.size]).toEqual([[], 0])
})

it('gives up on a storage that never answers, and works again with the next one', async () => {
  vi.useFakeTimers()
  try {
    let hangs = true
    const real = device.indexedDB
    const worker = start({indexedDB: {open: (...given) => (hangs ? {} : real.open(...given)), databases: () => real.databases()}})
    const asked = json(worker.open(), '/show')
    await vi.advanceTimersByTimeAsync(1500)
    expect(await asked).toBeUndefined()
    hangs = false
    vi.useRealTimers()
    await (await start().make()).put('/show', Response.json(1))
    expect(await json(worker.open(), '/show')).toBe(1)
  } finally {
    vi.useRealTimers()
  }
})
