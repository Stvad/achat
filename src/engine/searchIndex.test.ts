import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {attachSearchIndex, deleteSearchIndex, noteSearchIndex, startSearchWorker} from './searchIndex'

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

it('gives the engine a way to the index at once, and another one for each worker that doesn’t load, waiting longer each time', async () => {
  vi.stubGlobal('navigator', {locks: {request: async (_: string, hold: () => Promise<void>) => hold()}})
  const [attachSearchPort, askPage] = [vi.fn<(port: MessagePort) => void>(), vi.fn<(request: {port: MessagePort; lifeline: string}) => void>()]
  const replace = attachSearchIndex({attachSearchPort}, askPage)
  expect(attachSearchPort, 'before the engine does anything else').toHaveBeenCalledOnce()
  await vi.waitFor(() => expect(askPage).toHaveBeenCalledOnce())
  const [[engines], [{port}]] = [attachSearchPort.mock.calls[0], askPage.mock.calls[0]]
  const heard = new Promise(resolve => { engines.onmessage = ({data}) => resolve(data) })
  port.postMessage('from the index')
  expect(await heard).toBe('from the index')
  engines.close()

  vi.useFakeTimers()
  for (const [wait, times] of [[1000, 2], [2000, 3]]) {
    replace()
    await vi.advanceTimersByTimeAsync(wait - 1)
    expect(attachSearchPort).toHaveBeenCalledTimes(times - 1)
    await vi.advanceTimersByTimeAsync(1)
    expect([attachSearchPort.mock.calls.length, askPage.mock.calls.length]).toEqual([times, times])
  }
  expect(new Set(askPage.mock.calls.map(([{lifeline}]) => lifeline)).size, 'one engine').toBe(1)
})

it('ends a search worker that doesn’t load, and says so once', () => {
  const workers: {onerror?: ((event: object) => void) | null; terminate: () => void}[] = []
  vi.stubGlobal('Worker', class {
    terminate = vi.fn()
    postMessage = vi.fn()
    constructor() { workers.push(this) }
  })
  const [onFailed, preventDefault] = [vi.fn(), vi.fn()]
  startSearchWorker({port: new MessageChannel().port1, lifeline: 'engine'}, onFailed)
  workers[0].onerror!({message: 'no network', preventDefault})
  expect(workers[0].terminate).toHaveBeenCalled()
  expect(preventDefault, 'or the app takes it for a crash').toHaveBeenCalled()
  expect([onFailed.mock.calls.length, workers[0].onerror]).toEqual([1, null])
})
