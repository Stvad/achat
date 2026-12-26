import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {attachSearchIndex, deleteSearchIndex, noteSearchIndex} from './searchIndex'

const always = () => true
const failure = (name: string) => Object.assign(new Error(name), {name})
const storage = (removeEntry: () => Promise<void>) =>
  vi.stubGlobal('navigator', {storage: {getDirectory: async () => ({removeEntry})}})
const noStorage = () => vi.stubGlobal('navigator', {storage: {getDirectory: async () => { throw failure('UnknownError') }}})

beforeEach(async () => {
  localStorage.clear()
  storage(async () => {})
  noteSearchIndex()
  await vi.waitUntil(() => localStorage.length > 0)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('waits for the worker that has the index open, and is done when there is none', async () => {
  const removeEntry = vi.fn(async () => {})
    .mockRejectedValueOnce(failure('NoModificationAllowedError')).mockRejectedValueOnce(failure('NotFoundError'))
  storage(removeEntry)
  await deleteSearchIndex(always)
  expect(removeEntry).toHaveBeenCalledTimes(2)
})

it('says so when messages may be left behind', async () => {
  vi.useFakeTimers()
  for (const [prepare, reason] of [[() => storage(async () => { throw failure('UnknownError') }), 'UnknownError'], [noStorage, 'can’t be reached']] as const) {
    prepare()
    const deleted = expect(deleteSearchIndex(always)).rejects.toThrow(reason)
    await vi.runAllTimersAsync()
    await deleted
  }
})

it('deletes the index even when it was never noted', async () => {
  localStorage.clear()
  const removeEntry = vi.fn(async () => {})
  storage(removeEntry)
  await deleteSearchIndex(always)
  expect(removeEntry).toHaveBeenCalled()
})

it('has nothing to delete in a private window, where the index never reached the disk', async () => {
  localStorage.clear()
  vi.useFakeTimers()
  for (const prepare of [noStorage, () => vi.stubGlobal('navigator', {storage: {}})]) {
    prepare()
    noteSearchIndex()
    const deleted = deleteSearchIndex(always)
    await vi.runAllTimersAsync()
    await deleted
  }
})

it('deletes an index that was never noted even if the storage fails for a moment', async () => {
  localStorage.clear()
  const removeEntry = vi.fn(async () => {})
  const getDirectory = vi.fn(async () => ({removeEntry})).mockRejectedValueOnce(failure('UnknownError'))
  vi.stubGlobal('navigator', {storage: {getDirectory}})
  await deleteSearchIndex(always)
  expect(removeEntry).toHaveBeenCalled()
})

it('stops trying once another tab has finished erasing, since the index may be a new login’s', async () => {
  let wanted = true
  const removeEntry = vi.fn(async () => {
    wanted = false
    throw failure('NoModificationAllowedError')
  })
  storage(removeEntry)
  await deleteSearchIndex(() => wanted)
  expect(removeEntry).toHaveBeenCalledOnce()
})

it('leaves the index alone when another tab finishes erasing while the storage opens', async () => {
  let wanted = true
  const removeEntry = vi.fn(async () => {})
  vi.stubGlobal('navigator', {storage: {getDirectory: async () => {
    wanted = false
    return {removeEntry}
  }}})
  await deleteSearchIndex(() => wanted)
  expect(removeEntry).not.toHaveBeenCalled()
})

it('replaces a search worker that doesn’t load, waiting longer each time', async () => {
  vi.useFakeTimers()
  const workers: {onerror?: ((event: object) => void) | null; terminate: () => void; postMessage: () => void}[] = []
  vi.stubGlobal('Worker', class {
    terminate = vi.fn()
    postMessage = vi.fn()
    constructor() { workers.push(this) }
  })
  const attachSearchPort = vi.fn()
  const preventDefault = vi.fn()
  attachSearchIndex({attachSearchPort})
  workers[0].onerror!({message: 'no network', preventDefault})
  expect(workers[0].terminate).toHaveBeenCalled()
  expect(preventDefault, 'or the app takes it for a crash of the engine').toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1000)
  expect(attachSearchPort).toHaveBeenCalledTimes(2)
  workers[1].onerror!({message: 'no network', preventDefault})
  await vi.advanceTimersByTimeAsync(1000)
  expect(attachSearchPort).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1000)
  expect(attachSearchPort).toHaveBeenCalledTimes(3)
})
