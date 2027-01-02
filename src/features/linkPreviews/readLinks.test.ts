import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {MOST_MS, readLink, type Found} from './readLinks'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const start = () => {
  const work = {postMessage: vi.fn(), terminate: vi.fn(), onmessage: null, onerror: null} as unknown as Worker
  const told: Found[] = []
  let isOver = false
  void readLink({address: 'https://example.org/'}, found => void told.push(found), () => work).then(() => { isOver = true })
  const say = (data: unknown) => work.onmessage!({data} as MessageEvent)
  return {work, told, say, isOver: async () => { await Promise.resolve(); return isOver }}
}

it('asks once the worker is there, passes on what it says, and ends it', async () => {
  const {work, told, say, isOver} = start()
  expect(work.postMessage).not.toHaveBeenCalled()
  say('ready')
  expect(work.postMessage).toHaveBeenCalledExactlyOnceWith({address: 'https://example.org/'})
  say({title: 'A post', description: ''})
  say({title: 5, description: ''})
  say({picture: new ArrayBuffer(3)})
  expect(told).toEqual([{words: {title: 'A post', description: ''}}, {picture: expect.objectContaining({type: 'image/jpeg', size: 3}) as Blob}])
  expect(await isOver()).toBe(false)
  say('done')
  expect([await isOver(), vi.mocked(work.terminate).mock.calls.length]).toEqual([true, 1])
})

it('ends it if it takes too long or can’t be loaded', async () => {
  const [slow, broken] = [start(), start()]
  broken.work.onerror!(new Event('error') as ErrorEvent)
  expect([await broken.isOver(), await slow.isOver()]).toEqual([true, false])
  vi.advanceTimersByTime(MOST_MS)
  expect([await slow.isOver(), vi.mocked(slow.work.terminate).mock.calls.length]).toEqual([true, 1])
})
