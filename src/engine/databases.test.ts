import {afterEach, expect, it, vi} from 'vitest'
import {deleteDatabases, StillOpen} from './databases'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('waits for a database that is still open, and doesn’t call it deleted if it never closes', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('indexedDB', {databases: async () => [{name: 'open'}], deleteDatabase: () => ({})})
  const result = deleteDatabases(() => true).then(() => 'deleted', (error: Error) => error.message)
  await vi.advanceTimersByTimeAsync(6000)
  expect(await result).toContain('open')
})

it('names all that are still open, and deletes the others', async () => {
  vi.useFakeTimers()
  const deleted: string[] = []
  vi.stubGlobal('indexedDB', {databases: async () => ['a', 'b', 'c'].map(name => ({name})), deleteDatabase: (name: string) => {
    const request: {onsuccess?: () => void} = {}
    if (name === 'b') queueMicrotask(() => {
      deleted.push(name)
      request.onsuccess?.()
    })
    return request
  }})
  const result = deleteDatabases(() => true).then(() => 'deleted', (error: Error) => error.message)
  await vi.advanceTimersByTimeAsync(6000)
  expect([await result, deleted]).toEqual([expect.stringContaining('a, c'), ['b']])
})

it('says it, too, when another one fails for some other reason', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('indexedDB', {databases: async () => ['open', 'broken'].map(name => ({name})), deleteDatabase: (name: string) => {
    const request: {onerror?: () => void; error?: Error} = {error: new Error('internal error')}
    if (name === 'broken') queueMicrotask(() => request.onerror?.())
    return request
  }})
  const result = deleteDatabases(() => true).then(() => null, (error: Error) => error)
  await vi.advanceTimersByTimeAsync(6000)
  expect((await result)?.message).toMatch(/open is still open.*internal error/)
  expect(await result).not.toBeInstanceOf(StillOpen)
})

it('tries once more when the browser’s storage fails', async () => {
  let failures = 1
  const deleted: string[] = []
  vi.stubGlobal('indexedDB', {databases: async () => [{name: 'a'}], deleteDatabase: (name: string) => {
    const request: {onsuccess?: () => void; onerror?: () => void; error?: Error} = {}
    queueMicrotask(() => {
      if (failures-- > 0) return Object.assign(request, {error: new Error('internal error')}).onerror?.()
      deleted.push(name)
      request.onsuccess?.()
    })
    return request
  }})
  await deleteDatabases(() => true)
  expect(deleted).toEqual(['a'])

  failures = 2
  await expect(deleteDatabases(() => true)).rejects.toThrow('internal error')
})

it('doesn’t try again once the database isn’t meant any more', async () => {
  const deleteDatabase = vi.fn(() => {
    const request: {onerror?: () => void; error?: Error} = {error: new Error('internal error')}
    queueMicrotask(() => request.onerror?.())
    return request
  })
  vi.stubGlobal('indexedDB', {databases: async () => [{name: 'a'}], deleteDatabase})
  await deleteDatabases(() => !deleteDatabase.mock.calls.length)
  expect(deleteDatabase).toHaveBeenCalledOnce()
})
