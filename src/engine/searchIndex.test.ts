import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {deleteSearchIndex, noteSearchIndex} from './searchIndex'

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
  for (const prepare of [() => storage(async () => { throw failure('UnknownError') }), noStorage]) {
    prepare()
    const deleted = expect(deleteSearchIndex(always)).rejects.toThrow('UnknownError')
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
  noStorage()
  noteSearchIndex()
  await deleteSearchIndex(always)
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
