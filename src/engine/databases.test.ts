import {afterEach, expect, it, vi} from 'vitest'
import {deleteDatabases} from './databases'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('waits for a database that is still open, and doesn’t call it deleted if it never closes', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('indexedDB', {databases: async () => [{name: 'open'}], deleteDatabase: () => ({})})
  const result = deleteDatabases(() => true).then(() => 'deleted', (error: Error) => error.message)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(await result).toContain('open')
})
