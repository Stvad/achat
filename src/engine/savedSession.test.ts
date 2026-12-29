import {IDBFactory} from 'fake-indexeddb'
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
  await session.save(login()) // signing out takes it out of what's saved first, and can be cut off after that
  expect(await left()).toBeUndefined()
  await Promise.all(isSaved.mock.results.map(({value}) => value))
  expect(isSaved).toHaveBeenCalledTimes(4)
})
