import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {hearWhileAsleep} from './hears'
import {stayOpen} from './stayOpen'

const channels = new Set<Channel>()
class Channel {
  onmessage?: (event: {data: unknown}) => void
  said: unknown[] = []
  constructor(readonly name: string) { channels.add(this) }
  postMessage(data: unknown) { this.said.push(data) }
  close() { channels.delete(this) }
}
let visibilityState: DocumentVisibilityState
const held = new Set<string>()
beforeEach(() => {
  vi.useFakeTimers({now: 1000})
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibilityState)
  become('visible')
  vi.stubGlobal('BroadcastChannel', Channel)
  vi.stubGlobal('navigator', {locks: {request: async (name: string, _: unknown, hold: () => Promise<void>) => {
    held.add(name)
    await hold()
    held.delete(name)
  }}})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const become = (to: DocumentVisibilityState) => {
  visibilityState = to
  document.dispatchEvent(new Event('visibilitychange'))
}
const start = () => {
  let tell: (is: boolean) => void
  const stopTiming = vi.fn()
  const {stop: end, startsLate} = hearWhileAsleep({onRoomsAnswered: listener => { tell = listener; return stopTiming }})
  const [channel] = channels
  const ask = () => {
    channel.onmessage!({data: {asks: 'one'}})
    return channel.said.at(-1)
  }
  return {end, startsLate, channel, ask, stopTiming, answered: (is = true) => tell(is)}
}

it('says for how long nobody has looked, and for how long it was kept from doing anything', () => {
  const {ask, end} = start()
  expect(ask()).toEqual({answers: 'one', isBusy: false})
  become('hidden')
  vi.advanceTimersByTime(60_000)
  document.dispatchEvent(new Event('freeze'))
  vi.advanceTimersByTime(5000)
  expect(ask()).toEqual({answers: 'one', isBusy: false, hidden: 65_000, frozen: 5000})
  document.dispatchEvent(new Event('resume'))
  expect(ask()).toEqual({answers: 'one', isBusy: false, hidden: 65_000})
  become('visible')
  expect(ask()).toEqual({answers: 'one', isBusy: false})
  end()
})

it('goes on counting when its engine starts again', () => {
  const first = start()
  become('hidden')
  vi.advanceTimersByTime(60_000)
  first.end()
  const {ask, end} = start()
  vi.advanceTimersByTime(1000)
  expect(ask()).toEqual({answers: 'one', isBusy: false, hidden: 61_000})
  end()
})

it('says whether letting go would cut something off', () => {
  const {ask, end} = start()
  const done = stayOpen()
  expect(ask()).toMatchObject({isBusy: true})
  done()
  expect(ask()).toMatchObject({isBusy: false})
  end()
})

it('says how long the engine took to start, unless something else took part of that time', () => {
  const looked = start()
  vi.advanceTimersByTime(2000)
  looked.answered()
  vi.advanceTimersByTime(9000)
  looked.answered()
  expect(looked.ask()).toMatchObject({started: 2000})
  looked.end()

  for (const other of [({startsLate}: ReturnType<typeof start>) => startsLate(), ({answered}: ReturnType<typeof start>) => answered(false)]) {
    const late = start()
    other(late)
    late.answered()
    expect(late.ask()).toEqual({answers: 'one', isBusy: false})
    late.end()
  }

  const left = start()
  become('hidden')
  become('visible')
  left.answered()
  expect(left.ask()).not.toHaveProperty('started')
  left.end()

  visibilityState = 'hidden'
  const opened = start()
  vi.advanceTimersByTime(300)
  become('visible')
  opened.answered()
  expect(opened.ask()).toEqual({answers: 'one', isBusy: false})
  opened.end()
})

it('leaves the answers of others alone', () => {
  const {channel, end} = start()
  channel.onmessage!({data: {answers: 'one', isBusy: false}})
  expect(channel.said).toEqual([])
  end()
})

it('says that it knows the question for as long as its engine is there', async () => {
  const listens = vi.spyOn(document, 'addEventListener')
  const {end, stopTiming} = start()
  expect([...held]).toEqual(['achat-hears'])
  end()
  await vi.advanceTimersByTimeAsync(0)
  expect([held.size, channels.size, stopTiming.mock.calls.length]).toEqual([0, 0, 1])
  expect(listens.mock.calls.map(([, , options]) => (options as AddEventListenerOptions).signal?.aborted)).toEqual([true])
})
