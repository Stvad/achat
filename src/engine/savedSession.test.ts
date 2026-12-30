import {IDBFactory, IDBObjectStore} from 'fake-indexeddb'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {createSavedSession, emptySavedSession} from './savedSession'

/** What the engine saves, with these tokens for account x. */
const login = (refresh?: string, more = '', device = 'D1') => new TextEncoder().encode(JSON.stringify({more, accounts: refresh ? [{account_id: 'x', session: {credentials: {user: {user_id: '@me:x', device_id: device, access_token: `access-${refresh}`, refresh_token: refresh}}}}] : []}))
const inStore = <T,>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>) => new Promise<T>(resolve => {
  const opening = indexedDB.open('achat-session', 1)
  opening.onsuccess = () => {
    const request = act(opening.result.transaction('session', mode).objectStore('session'))
    request.transaction!.oncomplete = () => {
      opening.result.close()
      resolve(request.result)
    }
  }
})
const there = async () => {
  const bytes = await inStore('readonly', store => store.get('current') as IDBRequest<Uint8Array | undefined>)
  return bytes && new TextDecoder().decode(bytes)
}
/** As public/sw/login.js does, for whomever. */
const renewed = async (from: string, to: string, device?: string) => {
  await inStore('readwrite', store => store.put(login(to, '', device), 'current'))
  await inStore('readwrite', store => store.put({of: to, refresh_token: from}, 'before'))
}
const before = () => inStore('readonly', store => store.get('before') as IDBRequest<{of: string} | undefined>)
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()))
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const session = () => createSavedSession(async () => true)

it('leaves the tokens on the device as they are, whatever the engine saves besides', async () => {
  await session().save(login('A'))
  const mine = session()
  await mine.load()
  await renewed('A', 'B')
  await mine.save(login('A', 'something new'))
  expect(await there()).toBe(text(login('B', 'something new')))
  expect(await before(), 'it stays with its login').toMatchObject({of: 'B'})
  mine.gave('B', {account: 'x'})
  await renewed('B', 'C')
  await mine.save(login('B', 'and more'))
  expect(await there()).toBe(text(login('C', 'and more')))
})

it('saves the tokens of somebody who has signed in, also into the same account again', async () => {
  const mine = session()
  await mine.save(login('A'))
  await renewed('A', 'B')
  await mine.save(login('signed in again', '', 'D2'))
  expect(await there()).toBe(text(login('signed in again', '', 'D2')))
  expect(await before()).toBeUndefined()
  await renewed('signed in again', 'C', 'D2')
  await mine.save(login('signed in again', 'more', 'D2'))
  expect(await there()).toBe(text(login('C', 'more', 'D2')))
  expect(await before()).toMatchObject({of: 'C'})
})

it('knows new tokens that were saved although the browser never said so', async () => {
  const mine = session()
  await mine.save(login())
  await renewed('A', 'B') // A was saved by this, and then renewed
  await mine.save(login('A', 'more'))
  expect(await there()).toBe(text(login('B', 'more')))
})

it('says whose tokens they are, once they’re on the device', async () => {
  const mine = session()
  const saving = mine.save(login('A'))
  expect(await mine.accountOf('A')).toMatchObject({account: 'x'})
  await saving
  await expect(mine.accountOf('B')).rejects.toThrow('isn’t on the device')
  await mine.clear()
  await expect(mine.accountOf('A')).rejects.toThrow('isn’t on the device')
})

it('puts back what the browser has lost, but over nothing, and not after signing out', async () => {
  const mine = session()
  expect(await mine.putBack()).toBe(false)
  await mine.save(login('A'))
  vi.stubGlobal('indexedDB', new IDBFactory())
  expect(await mine.putBack()).toBe(true)
  expect(await there()).toBe(text(login('A')))
  await renewed('A', 'B')
  expect(await mine.putBack()).toBe(true)
  expect(await there()).toBe(text(login('B')))
  await mine.clear()
  expect(await mine.putBack()).toBe(false)
})

it('writes nothing over the login of somebody who has signed in since', async () => {
  const mine = session()
  await mine.save(login('A'))
  await inStore('readwrite', store => store.put(login('theirs', '', 'D2'), 'current'))
  await mine.save(login('A', 'more'))
  expect(await there()).toBe(text(login('theirs', '', 'D2')))
})

it('needs no other entry for that, which could be broken', async () => {
  const mine = session()
  await mine.save(login('A'))
  const get = IDBObjectStore.prototype.get
  vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (this: IDBObjectStore, key) {
    if (key !== 'before') return get.call(this, key)
    // What a broken entry does: the request fails, and that ends the transaction, unless somebody deals with it.
    return this.add('in the way', 'current')
  } as typeof get)
  await mine.save(login('B', '', 'D2'))
  vi.restoreAllMocks()
  expect(await there()).toBe(text(login('B', '', 'D2')))
})

it('leaves the login be once it isn’t to be erased any more, because it can be the next one’s', async () => {
  await createSavedSession(async () => true).save(login('new'))
  expect(await emptySavedSession(() => false)).toBe(false)
  expect(await inStore('readonly', store => store.count())).toBe(1)
  expect(await emptySavedSession(() => true)).toBe(true)
  expect(await inStore('readonly', store => store.count())).toBe(0)
})

it('makes no place for a login only to empty it', async () => {
  expect(await emptySavedSession(() => true)).toBe(true)
  expect(await indexedDB.databases()).toEqual([])
})
