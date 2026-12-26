import {afterEach, expect, it, vi} from 'vitest'
import {wipe} from './device'
import type {Engine} from './engine'
import {eraseOldVersion} from './oldVersion'

vi.mock('./oldVersion', () => ({eraseOldVersion: vi.fn()}))
afterEach(() => vi.unstubAllGlobals())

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
  vi.mocked(eraseOldVersion).mockRejectedValue(new Error('stuck'))
  await expect(wipe({stop: async () => {}} as Engine)).rejects.toThrow('stuck')
  expect(deleted).toEqual(['achat-session', 'achat-account-a1'])
  expect(localStorage.getItem('achat.oauth-pending')).toBeNull()
})
