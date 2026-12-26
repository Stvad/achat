import {afterEach, expect, it, vi} from 'vitest'
import {finishErasing, losesKeys, wipe} from './device'
import type {Engine} from './engine'
import {eraseOldVersion} from './oldVersion'

vi.mock('./oldVersion', () => ({eraseOldVersion: vi.fn()}))
afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

it('deletes the engine’s data even when erasing the old version’s fails, and says that it failed', async () => {
  const deleted: string[] = []
  vi.stubGlobal('indexedDB', {
    databases: async () => [{name: 'achat-session'}, {name: 'achat-account-a1'}],
    deleteDatabase: (name: string) => {
      deleted.push(name)
      const request: {onsuccess?: () => void} = {}
      queueMicrotask(() => request.onsuccess?.())
      return request
    },
  })
  localStorage.setItem('achat.oauth-pending', '{}')
  vi.mocked(eraseOldVersion).mockRejectedValueOnce(new Error('stuck'))
  await expect(wipe({stop: async () => {}} as Engine)).rejects.toThrow('stuck')
  expect(deleted).toEqual(['achat-session', 'achat-account-a1'])
  expect(localStorage.getItem('achat.oauth-pending')).toBeNull()
})

it('finishes on the next start what it couldn’t erase, and only then', async () => {
  const deleted: string[] = []
  vi.stubGlobal('indexedDB', {
    databases: async () => [{name: 'achat-account-a1'}],
    deleteDatabase: (name: string) => {
      deleted.push(name)
      const request: {onsuccess?: () => void} = {}
      queueMicrotask(() => request.onsuccess?.())
      return request
    },
  })
  await finishErasing()
  expect(deleted).toEqual([])

  vi.mocked(eraseOldVersion).mockRejectedValueOnce(new Error('stuck'))
  await expect(wipe({stop: async () => {}} as Engine)).rejects.toThrow('stuck')
  deleted.length = 0
  await finishErasing()
  expect(deleted).toEqual(['achat-account-a1'])
  deleted.length = 0
  await finishErasing()
  expect(deleted).toEqual([])
})

it('warns about keys that exist only here, and when it can’t tell', async () => {
  const engine = (answer: object | Error) => ({rpc: {encryption: {signOutSafety: async () => {
    if (answer instanceof Error) throw answer
    return answer
  }}}}) as unknown as Engine
  const safe = {encryption: {recovery: 'enabled'}, backup_uploaded: true, has_encrypted_rooms: true}
  expect(await losesKeys(engine(safe))).toBe(false)
  expect(await losesKeys(engine({...safe, has_encrypted_rooms: false, backup_uploaded: false}))).toBe(false)
  expect(await losesKeys(engine({...safe, backup_uploaded: false}))).toBe(true)
  expect(await losesKeys(engine({...safe, encryption: {recovery: 'disabled'}}))).toBe(true)
  expect(await losesKeys(engine(new Error('no answer')))).toBe(true)
})
