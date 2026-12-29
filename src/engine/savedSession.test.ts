import {IDBFactory, IDBObjectStore} from 'fake-indexeddb'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {createSavedSession, type Before} from './savedSession'

const login = (refresh?: string, more = '') => new TextEncoder().encode(JSON.stringify({accounts: refresh ? [{refresh_token: refresh, more}] : []}))
/** What's there, whomever it belongs to. */
const left = () => new Promise<unknown>(resolve => {
  const opening = indexedDB.open('achat-session', 1)
  opening.onsuccess = () => {
    const reading = opening.result.transaction('session').objectStore('session').get('before')
    reading.onsuccess = () => {
      opening.result.close()
      resolve(reading.result)
    }
  }
})
beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()))
afterEach(() => void vi.unstubAllGlobals())

it('keeps the refresh token before the newest only as long as that login is there', async () => {
  let latest: Before | undefined
  const isSaved = vi.fn(async (text: string) => {
    expect(text, 'only once it’s on the device').toContain(new TextDecoder().decode(await session.load() ?? undefined))
  })
  const session = createSavedSession(async () => true, {latest: () => latest, isSaved})
  await session.save(login('A'))
  expect(await session.before('A')).toBeUndefined()
  latest = {of: 'B', refresh_token: 'A'}
  await session.save(login('B'))
  expect(await session.before('B')).toBe('A')
  expect(await session.before('C')).toBeUndefined()

  latest = undefined // as after a start
  await session.save(login('B', 'something else about it'))
  expect(await session.before('B')).toBe('A')
  await session.save(login())
  expect(await left()).toBeUndefined()
  await Promise.all(isSaved.mock.results.map(({value}) => value))
  expect(isSaved).toHaveBeenCalledTimes(4)
})

it('saves a login also when the one before it can’t be read', async () => {
  const session = createSavedSession(async () => true)
  await session.save(login('A'))
  const get = IDBObjectStore.prototype.get
  vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (this: IDBObjectStore, key) {
    if (key !== 'before') return get.call(this, key)
    // What a broken entry does: the request fails, and that ends the transaction, unless somebody deals with it.
    return this.add('in the way', 'current')
  } as typeof get)
  await session.save(login('B'))
  vi.restoreAllMocks()
  expect(await session.load()).toEqual(login('B'))
})

const persisted = (refresh: string, more = '', id = 'a1', device = 'D') => new TextEncoder().encode(JSON.stringify({active_account_id: id, accounts: [{account_id: id, session: {credentials: {user: {device_id: device, access_token: `access-${refresh}`, refresh_token: refresh}}}, more}]}))
const tokens = (refresh: string) => ({access_token: `access-${refresh}`, refresh_token: refresh})
/** As the service worker leaves it (public/sw/login.js). */
const renewedElsewhere = (refresh: string, before: string, bytes = persisted(refresh)) => new Promise<void>(resolve => {
  const opening = indexedDB.open('achat-session', 1)
  opening.onsuccess = () => {
    const writing = opening.result.transaction('session', 'readwrite')
    writing.objectStore('session').put(bytes, 'current')
    writing.objectStore('session').put({of: refresh, ...tokens(before)}, 'before')
    writing.oncomplete = () => {
      opening.result.close()
      resolve()
    }
  }
})

it('knows a login that this engine never had, and only gives that', async () => {
  const first = createSavedSession(async () => true)
  await first.save(persisted('A'))
  const session = createSavedSession(async () => true)
  await session.load()
  expect(await session.newer('A')).toBeUndefined()
  expect(await session.newer('B'), 'which couldn’t be saved').toBeUndefined()
  await renewedElsewhere('B', 'A')
  await renewedElsewhere('C', 'B')
  expect(await session.newer('A')).toEqual(tokens('C'))
  expect(await session.newer('A'), 'if the engine asks again').toEqual(tokens('C'))
  expect(await session.newer('C')).toBeUndefined()
})

it('doesn’t save an older login over that one, but whatever else is new', async () => {
  const session = createSavedSession(async () => true)
  await session.save(persisted('A'))
  await renewedElsewhere('B', 'A')
  await session.save(persisted('A', 'new'))
  expect(await session.load()).toEqual(persisted('B', 'new'))
  expect(await session.before('B')).toBe('A')
  await renewedElsewhere('C', 'B')
  await session.newer('A')
  await session.save(persisted('A', 'late'))
  expect(await session.load(), 'also once the engine has heard of it').toEqual(persisted('C', 'late'))
})

it('tries again, and writes nothing over it, when it can’t read which login is there', async () => {
  const session = createSavedSession(async () => true)
  await session.save(persisted('A'))
  await renewedElsewhere('B', 'A')
  const get = IDBObjectStore.prototype.get
  let fails = 2
  vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (this: IDBObjectStore, key) {
    return key === 'current' && fails-- > 0 ? this.add('in the way', 'current') : get.call(this, key)
  } as typeof get)
  await session.save(persisted('A', 'new'))
  vi.restoreAllMocks()
  expect(await session.load()).toEqual(persisted('B', 'new'))
  expect(await session.before('B')).toBe('A')
})

it('saves a login that it has just got over one that it doesn’t know', async () => {
  const session = createSavedSession(async () => true)
  await session.save(persisted('A'))
  await renewedElsewhere('B', 'A')
  await session.save(persisted('C'))
  expect(await session.load(), 'the server has ended the other one for this').toEqual(persisted('C'))
  const nameless = (refresh: string) => new TextEncoder().encode(new TextDecoder().decode(persisted(refresh)).replace('"device_id":"D",', ''))
  await session.save(nameless('X'))
  await renewedElsewhere('Y', 'X', nameless('Y'))
  await session.save(nameless('Z'))
  expect(await session.load(), 'also when it doesn’t say of which device it is').toEqual(nameless('Z'))
})

it('saves another account’s login, or that there’s none, as it is', async () => {
  const session = createSavedSession(async () => true)
  await session.save(persisted('A'))
  await renewedElsewhere('B', 'A')
  await session.save(persisted('X', '', 'a2'))
  expect(await session.load()).toEqual(persisted('X', '', 'a2'))
  await renewedElsewhere('Y', 'X')
  await session.save(login())
  expect(await session.load()).toEqual(login())
})

it('doesn’t mix two logins of the same account', async () => {
  const session = createSavedSession(async () => true)
  await session.save(persisted('A'))
  await renewedElsewhere('B', 'A')
  await session.save(persisted('X', '', 'a1', 'another device'))
  expect(await session.load()).toEqual(persisted('X', '', 'a1', 'another device'))
  await renewedElsewhere('C', 'B')
  expect(await session.newer('X')).toBeUndefined()
})

it('saves the login also when what’s there makes no sense, or can’t be read', async () => {
  const session = createSavedSession(async () => true)
  await session.save(new TextEncoder().encode('{'))
  await session.save(persisted('A'))
  expect(await session.load()).toEqual(persisted('A'))
  const get = IDBObjectStore.prototype.get
  vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (this: IDBObjectStore, key) {
    return key === 'current' ? this.add('in the way', 'current') : get.call(this, key)
  } as typeof get)
  await session.save(persisted('B'))
  vi.restoreAllMocks()
  expect(await session.load()).toEqual(persisted('B'))
})
