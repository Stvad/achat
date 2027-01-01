import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {CodePart} from '@/app/extensionPoints'
import type {Told} from './colourWorker'
import {createColours, KEPT, LONGEST, MOST_MS} from './colours'

const PARTS: CodePart[] = [{start: 0, end: 1, colour: 'number'}]
const createWorker = () => {
  const worker = {
    postMessage: vi.fn(), terminate: vi.fn(), onmessage: null as Worker['onmessage'], onerror: null as Worker['onerror'],
    tell: (told: Told) => worker.onmessage!.call(worker as unknown as Worker, {data: told} as MessageEvent),
    fail: () => worker.onerror!.call(worker as unknown as Worker, {message: 'offline'} as ErrorEvent),
  }
  return worker
}
let workers: ReturnType<typeof createWorker>[]
let find: ReturnType<typeof createColours>
const settle = () => vi.advanceTimersByTimeAsync(0)
beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  workers = []
  find = createColours(() => (workers.push(createWorker()), workers.at(-1)!))
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('asks one worker for one block after the other, and only once for each', async () => {
  const [one, two] = [find('1', 'js'), find('2', 'js')]
  await settle()
  expect(workers[0].postMessage.mock.calls).toEqual([[{code: '1', language: 'js'}]])
  workers[0].tell('ready')
  workers[0].tell(PARTS)
  expect(await one).toBe(PARTS)
  await settle()
  expect(workers[0].postMessage).toHaveBeenLastCalledWith({code: '2', language: 'js'})
  workers[0].tell([])
  expect(await two).toEqual([])
  expect(await find('1', 'js')).toBe(PARTS)
  expect(workers[0].postMessage).toHaveBeenCalledTimes(2)
  expect(workers).toHaveLength(1)
})

it('ends a worker that takes too long, never tries that code again, and goes on with the next', async () => {
  const [bad, good] = [find('bad', 'js'), find('good', 'js')]
  await settle()
  workers[0].tell('ready')
  await vi.advanceTimersByTimeAsync(MOST_MS)
  expect(await bad).toEqual([])
  expect(workers[0].terminate).toHaveBeenCalled()
  workers[1].tell('ready')
  workers[1].tell(PARTS)
  expect(await good).toBe(PARTS)
  expect(await find('bad', 'js')).toEqual([])
  expect(workers).toHaveLength(2)
})

it('limits the time for each block, also once the worker is there', async () => {
  const one = find('1', 'js')
  await settle()
  workers[0].tell('ready')
  workers[0].tell(PARTS)
  await one
  await vi.advanceTimersByTimeAsync(MOST_MS * 2)
  const bad = find('bad', 'js')
  await vi.advanceTimersByTimeAsync(MOST_MS)
  expect(await bad).toEqual([])
})

it('waits for a slow connection, and tries again when there was none', async () => {
  const found = find('1', 'js')
  await vi.advanceTimersByTimeAsync(MOST_MS * 5)
  expect(workers[0].terminate).not.toHaveBeenCalled()
  const failed = expect(found).rejects.toThrow('offline')
  workers[0].fail()
  await failed
  const again = find('1', 'js')
  await settle()
  workers[1].tell('ready')
  workers[1].tell(PARTS)
  expect(await again).toBe(PARTS)
})

it('asks again for the same code in another language, and for what it no longer remembers', async () => {
  const answer = async (code: string, language: string) => {
    const found = find(code, language)
    await settle()
    workers[0].tell('ready')
    workers[0].tell(PARTS)
    await found
  }
  await answer('1', 'js')
  await answer('1', 'python')
  expect(workers[0].postMessage).toHaveBeenLastCalledWith({code: '1', language: 'python'})
  for (let i = 0; i < KEPT; i++) await answer(`${i} more`, 'js')
  await answer('1', 'js')
  expect(workers[0].postMessage).toHaveBeenCalledTimes(KEPT + 3)
})

it('gives the next worker all of its time when the one before broke', async () => {
  const one = find('1', 'js')
  const failed = expect(one).rejects.toThrow('offline')
  await settle()
  workers[0].tell('ready')
  await vi.advanceTimersByTimeAsync(MOST_MS / 2)
  workers[0].fail()
  await failed
  const two = find('2', 'js')
  await settle()
  await vi.advanceTimersByTimeAsync(MOST_MS)
  workers[1].tell('ready')
  workers[1].tell(PARTS)
  await two
  void find('3', 'js')
  await settle()
  expect(workers).toHaveLength(2)
})

it('leaves very long code alone', async () => {
  expect(await find('1'.repeat(LONGEST + 1), 'js')).toEqual([])
  expect(workers).toEqual([])
})
