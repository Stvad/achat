import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {Looked} from './convert'
import type {Plan} from './plan'
import {createSmaller, STUCK_MS} from './smaller'
import type {Asked, Told} from './worker'

const [plan, source] = [{height: 720} as Plan, {seconds: 9} as Looked]
const file = (name = 'walk.mov', type = 'video/quicktime') => new File(['long'], name, {type, lastModified: 7})
const made: Told = {kind: 'made', video: new Blob(['short'])}
const failed: Told = {kind: 'failed', why: 'Decoder failure'}

/** Not `vi.waitFor`, which moves the clock. */
const turn = () => new Promise(resolve => setImmediate(resolve))

let hidden = false
const setHidden = (is: boolean) => {
  hidden = is
  document.dispatchEvent(new Event('visibilitychange'))
}
beforeEach(() => {
  hidden = false
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (hidden ? 'hidden' : 'visible'))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const setUp = () => {
  const works: {asked: Asked[]; ended: boolean; tell: (told: Told) => void}[] = []
  const smaller = createSmaller(() => {
    const asked: Asked[] = []
    const work = {postMessage: (one: Asked) => void asked.push(one), terminate: () => { mine.ended = true }, onmessage: null as Worker['onmessage'], onerror: null}
    const mine = {asked, ended: false, tell: (told: Told) => work.onmessage!.call(work as never, {data: told} as MessageEvent)}
    works.push(mine)
    return work
  }, () => true)
  const stop = new AbortController()
  const progress = vi.fn()
  /** The one at work, once there are `count` so far. */
  const work = async (count: number) => {
    await turn()
    expect(works).toHaveLength(count)
    return works[count - 1]
  }
  return {works, smaller, stop, progress, work, make: (one = file()) => smaller.make(one, plan, source, stop.signal, progress)}
}

it('makes a video smaller, and frees what it took', async () => {
  const {make, work, progress} = setUp()
  const making = make()
  const {tell} = await work(1)
  tell({kind: 'progress', done: 0.5})
  tell(made)
  const {name, type, size, lastModified} = await making
  expect({name, type, size, lastModified}).toEqual({name: 'walk.mp4', type: 'video/mp4', size: 5, lastModified: 7})
  expect(progress).toHaveBeenCalledWith(0.5)
  expect((await work(1)).ended).toBe(true)
})

it('makes one after the other, also after one that failed or was stopped', async () => {
  const {make, work, works, stop, smaller, progress} = setUp()
  const own = new AbortController()
  const [first, second, third] = [smaller.make(file('1.mp4'), plan, source, own.signal, progress), make(), make()]
  await work(1)
  own.abort()
  await expect(first).rejects.toThrow()
  ;(await work(2)).tell(made)
  await second
  const last = await work(3)
  expect(works.map(({ended}) => ended)).toEqual([true, true, false])
  stop.abort()
  await expect(third).rejects.toThrow()
  expect(last.ended).toBe(true)
})

it('tries once more after a failure, and then says so', async () => {
  const {make, work} = setUp()
  const making = make()
  ;(await work(1)).tell(failed)
  ;(await work(2)).tell(failed)
  await expect(making).rejects.toThrow('Decoder failure')
})

it('starts again as often as it takes once somebody is back, also if the browser took the decoder away before it said that achat is hidden', async () => {
  const {make, work, works, progress} = setUp()
  const making = make()
  for (const round of [0, 1, 2]) {
    ;(await work(2 * round + 1)).tell(failed)
    const second = await work(2 * round + 2)
    setHidden(true)
    second.tell(failed)
    await turn()
    expect(works).toHaveLength(2 * round + 2)
    setHidden(false)
  }
  expect(progress).toHaveBeenLastCalledWith(0)
  ;(await work(7)).tell(made)
  expect((await making).size).toBe(5)
})

it('waits with a video that was picked in the background, and gives up waiting when it’s taken out', async () => {
  const {make, works, stop} = setUp()
  setHidden(true)
  const making = make()
  await turn()
  expect(works).toHaveLength(0)
  stop.abort()
  await expect(making).rejects.toThrow()
})

it('ends one that’s stuck, but not because it stood still in the background', async () => {
  const {make, work, works} = setUp()
  const making = make()
  const first = await work(1)
  vi.advanceTimersByTime(STUCK_MS - 1)
  first.tell({kind: 'progress', done: 0.1})
  vi.advanceTimersByTime(STUCK_MS - 1)
  setHidden(true)
  vi.advanceTimersByTime(10 * STUCK_MS)
  setHidden(false)
  vi.advanceTimersByTime(STUCK_MS - 1)
  expect(first.ended).toBe(false)
  vi.advanceTimersByTime(1)
  expect(first.ended).toBe(true)
  await work(2)
  vi.advanceTimersByTime(STUCK_MS)
  await work(3) // the first was hidden for a while
  vi.advanceTimersByTime(STUCK_MS)
  await expect(making).rejects.toThrow('It got stuck.')
  expect(works.every(({ended}) => ended)).toBe(true)
})

it('looks only at videos that it can change', async () => {
  const {smaller, stop, work, works} = setUp()
  for (const one of [file('a.jpg', 'image/jpeg'), file('a.webm', 'video/webm'), file('mp4', '')]) expect(await smaller.look(one, stop.signal)).toBeNull()
  expect(works).toHaveLength(0)
  const looking = smaller.look(file('a.MP4', ''), stop.signal)
  ;(await work(1)).tell({kind: 'looked', found: source})
  expect(await looking).toBe(source)
  const broken = smaller.look(file(), stop.signal)
  ;(await work(2)).tell(failed)
  expect(await broken).toBeNull()
  expect(await createSmaller(() => { throw new Error('not here') }, () => false).look(file(), stop.signal)).toBeNull()
})
