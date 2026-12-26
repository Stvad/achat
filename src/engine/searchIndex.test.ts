import {afterEach, expect, it, vi} from 'vitest'
import {deleteSearchIndex} from './searchIndex'

const failure = (name: string) => Object.assign(new Error(name), {name})
const storage = (removeEntry: () => Promise<void>) =>
  vi.stubGlobal('navigator', {storage: {getDirectory: async () => ({removeEntry})}})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('waits for the worker that has the index open, and is done when there is none', async () => {
  const removeEntry = vi.fn(async () => {})
    .mockRejectedValueOnce(failure('NoModificationAllowedError')).mockRejectedValueOnce(failure('NotFoundError'))
  storage(removeEntry)
  await deleteSearchIndex()
  expect(removeEntry).toHaveBeenCalledTimes(2)
})

it('says so when messages may be left behind', async () => {
  vi.useFakeTimers()
  storage(async () => { throw failure('NoModificationAllowedError') })
  const deleted = expect(deleteSearchIndex()).rejects.toThrow('NoModificationAllowedError')
  await vi.runAllTimersAsync()
  await deleted
})
