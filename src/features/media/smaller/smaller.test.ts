import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {Looked, Plan} from './plan'
import {CLOSE_MS, createSmaller, STUCK_MS} from './smaller'
import {Stuck} from './safari'
import type {Asked, Told} from './smallerWorker'

const [plan, source] = [{height: 720} as Plan, {seconds: 9} as Looked]
const file = (name = 'walk.mov', type = 'video/quicktime') => new File(['long'], name, {type, lastModified: 7})
const made: Told = {kind: 'made', video: new Blob(['short'])}
const failed: Told = {kind: 'failed', why: 'Decoder failure'}

/** Not `vi.waitFor`, which moves the clock. */
const turn = () => new Promise(resolve => setImmediate(resolve))

const pass = async (ms: number) => {
  vi.advanceTimersByTime(ms)
  await turn()
}

let hidden = false
const setHidden = (is: boolean) => {
  hidden = is
  document.dispatchEvent(new Event('visibilitychange'))
}
beforeEach(() => {
  hidden = false
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (hidden ? 'hidden' : 'visible'))
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36')
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const setUp = () => {
  const works: {asked: Asked[]; closed: boolean; ended: boolean; tell: (told: Told) => void}[] = []
  const smaller = createSmaller(() => {
    const asked: Asked[] = []
    const work = {postMessage: (one: Asked) => 'stop' in one ? void (mine.closed = true) : void asked.push(one), terminate: () => { mine.ended = true }, onmessage: null as Worker['onmessage'], onerror: null as Worker['onerror']}
    const mine = {asked, closed: false, ended: false, tell: (told: Told) => work.onmessage?.call(work as never, {data: told} as MessageEvent)}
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
  expect(works.map(({ended}) => ended)).toEqual([false, true, false])
  await pass(CLOSE_MS)
  expect(works[0].ended).toBe(true)
  stop.abort()
  await expect(third).rejects.toThrow()
  expect(last.closed).toBe(true)
})

it('gives one up at once, also while others are before it', async () => {
  const {make, smaller, progress, work} = setUp()
  const first = make()
  const {tell} = await work(1)
  const own = new AbortController()
  const waiting = smaller.make(file(), plan, source, own.signal, progress)
  own.abort()
  await expect(waiting).rejects.toThrow()
  await expect(smaller.make(file(), plan, source, own.signal, progress)).rejects.toThrow()
  tell(made)
  await first
})

it('tries once more after a failure, and then says so', async () => {
  const {make, work} = setUp()
  const making = make()
  const first = await work(1)
  first.tell(failed)
  const second = await work(2)
  second.tell(failed)
  await expect(making).rejects.toThrow('Decoder failure')
  expect([first, second].map(({asked: [one]}) => 'make' in one && one.make?.gentle)).toEqual([false, true])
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

it('ends its work at once in Safari when achat isn’t in front, and begins again after that', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.3.1 Safari/605.1.15')
  const {make, work} = setUp()
  const making = make()
  const first = await work(1)
  setHidden(true)
  expect([first.closed, first.ended]).toEqual([true, false])
  await pass(CLOSE_MS)
  expect(first.ended).toBe(true)
  await work(1)
  setHidden(false)
  ;(await work(2)).tell(made)
  expect((await making).size).toBe(5)
})

it('takes it for an interruption also if achat is hidden already and hasn’t been told', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.3.1 Safari/605.1.15')
  const {make, work} = setUp()
  const making = make()
  ;(await work(1)).tell(failed)
  const second = await work(2)
  hidden = true // as an iPad does it: the event comes a moment later
  second.tell({kind: 'progress', done: 0.1})
  await turn()
  setHidden(true)
  await work(2)
  setHidden(false)
  ;(await work(3)).tell(made)
  expect((await making).size).toBe(5)
})

it('says at once that Safari is stuck, where trying again would help nobody', async () => {
  const {make, work, works, smaller, stop} = setUp()
  const stuck: Told = {kind: 'failed', why: 'It got stuck.', isStuck: true}
  const elsewhere = make()
  ;(await work(1)).tell(stuck)
  ;(await work(2)).tell(stuck)
  const error = await elsewhere.catch((error: unknown) => error)
  expect(error).toBeInstanceOf(Error)
  expect(error, 'only Safari stays so').not.toBeInstanceOf(Stuck)
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.3.1 Safari/605.1.15')
  const [making, looking] = [make(), smaller.look(file(), stop.signal)]
  ;(await work(4)).tell(stuck)
  works[2].tell(stuck)
  await expect(making).rejects.toThrow(Stuck)
  await expect(looking).rejects.toThrow(Stuck)
  expect(works).toHaveLength(4)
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
  expect(first.closed).toBe(false)
  vi.advanceTimersByTime(1)
  expect(first.closed).toBe(true)
  await work(2)
  vi.advanceTimersByTime(STUCK_MS)
  await work(3) // the first was hidden for a while
  vi.advanceTimersByTime(STUCK_MS)
  await expect(making).rejects.toThrow('It got stuck.')
  expect(works.every(({closed}) => closed)).toBe(true)
})

it('looks only at videos that it can change', async () => {
  const {smaller, stop, work} = setUp()
  for (const one of [file('a.jpg', 'image/jpeg'), file('a.webm', 'video/webm'), file('mp4', '')]) expect(smaller.takes(one)).toBe(false)
  expect([file('a.MP4', ''), file()].map(smaller.takes)).toEqual([true, true])
  expect(createSmaller(undefined, () => false).takes(file())).toBe(false)
  const looking = smaller.look(file(), stop.signal)
  ;(await work(1)).tell({kind: 'looked', found: source})
  expect(await looking).toBe(source)
  const broken = smaller.look(file(), stop.signal)
  ;(await work(2)).tell(failed)
  ;(await work(3)).tell(failed)
  expect(await broken).toBeNull()
  const interrupted = smaller.look(file(), stop.signal)
  setHidden(true)
  ;(await work(4)).tell(failed)
  setHidden(false)
  ;(await work(5)).tell({kind: 'looked', found: source})
  expect(await interrupted).toBe(source)
})
