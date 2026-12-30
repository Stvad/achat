import {IDBFactory} from 'fake-indexeddb'
import {afterEach, expect, it, vi} from 'vitest'
import {watchOpenings} from './openings'

afterEach(() => { vi.useRealTimers() })

const answered = (request: IDBOpenDBRequest) => new Promise((resolve, reject) => {
  request.addEventListener('success', () => resolve(request.result))
  request.addEventListener('error', () => reject(request.error))
})

it('ends only once all that was being opened is open, or has failed', async () => {
  const databases = new IDBFactory()
  const openings = watchOpenings(databases)
  await answered(databases.open('newer', 2))
  const heard: string[] = []
  for (const name of ['one', 'two']) databases.open(name).addEventListener('success', () => heard.push(name))
  databases.open('newer', 1).addEventListener('error', () => heard.push('failed')) // it's a later version already
  await openings.end()
  expect(heard.toSorted()).toEqual(['failed', 'one', 'two'])
})

it('lets nothing be opened after that', async () => {
  const databases = new IDBFactory()
  const open = vi.spyOn(databases, 'open')
  const openings = watchOpenings(databases)
  const ending = openings.end()
  expect(() => databases.open('late')).toThrow('ending')
  await ending
  expect(() => databases.open('later')).toThrow('ending')
  expect(open).not.toHaveBeenCalled()
})

it('doesn’t wait long for one that the browser never answers', async () => {
  vi.useFakeTimers()
  const databases = {open: () => new EventTarget()} as unknown as IDBFactory
  const openings = watchOpenings(databases)
  databases.open('stuck')
  const ended = vi.fn()
  void openings.end().then(ended)
  await vi.advanceTimersByTimeAsync(1000)
  expect(ended).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(5000)
  expect(ended).toHaveBeenCalled()
})

it('opens with a version only if there’s one given', async () => {
  const databases = new IDBFactory()
  const open = vi.spyOn(databases, 'open')
  watchOpenings(databases)
  await Promise.all([answered(databases.open('a')), answered(databases.open('b', 3))])
  expect(open.mock.calls).toEqual([['a'], ['b', 3]])
})
