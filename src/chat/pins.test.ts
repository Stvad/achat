import {expect, it, onTestFinished, vi} from 'vitest'
import type {Message, Quote} from './api'
import type {ChatCore} from './core'
import {fakeEngine, refusal} from './engine.testing'
import {createPins} from './pins'

const ROOM = '!r:x'
/** A room as its server has it, and an engine that hears of changes only when `hear` is called. */
const setUp = ({pinned = ['$a', '$b'], mayPin = true} = {}) => {
  let [server, may] = [pinned, mayPin]
  let heard = pinned
  const gaps: ((roomId: string) => void)[] = []
  const setPinned = vi.fn(async ({event_id: id, pinned: isPinned}: {event_id: string; pinned: boolean}) => (server = isPinned ? [...heard, id] : heard.filter(each => each !== id)))
  const unsubscribe = vi.fn(async () => null)
  const subscribePins = vi.fn(async () => ({subscription: 1, pins: {pinned_ids: heard, unread: 0, fresh_ids: []}}))
  const {engine, emit} = fakeEngine({timeline: {subscribePins, unsubscribe, setPinned}, members: {permissions: async () => ({can_pin: may})}})
  const words = new Map<string, Partial<Quote>>()
  const changed = vi.fn(async () => {})
  const pins = createPins({engine, changed, onGap: (act: (roomId: string) => void) => gaps.push(act)} as unknown as ChatCore, {
    quotesOf: (_, ids) => ids.map(id => ({id, senderName: 'Bea', text: id, state: 'known', trustIssue: null, ...words.get(id)})),
  })
  return {
    pins, subscribePins, unsubscribe, setPinned, emit, words, changed, gap: () => gaps.forEach(act => act(ROOM)),
    hear: (now = server) => {
      heard = server = now
      emit({type: 'pinned_view_diff', subscription: 1, changes: [{op: 'pins', pins: {pinned_ids: now, unread: 0, fresh_ids: []}}]})
    },
    lets: (now: boolean) => { may = now },
    ids: () => pins.list(ROOM)?.map(({id}) => id),
    server: () => server,
  }
}
const message = (eventId: string | null, over: Partial<Message> = {}) => ({roomId: ROOM, eventId, status: 'sent', kind: 'm.text', ...over}) as Message
const settled = () => new Promise(resolve => setTimeout(resolve))

it('has what’s pinned while somebody looks, the newest pin first', async () => {
  const {pins, ids, hear, changed} = setUp()
  expect(ids(), 'not known yet').toBeUndefined()
  pins.watch(ROOM)
  await settled()
  expect(ids()).toEqual(['$b', '$a'])
  changed.mockClear()
  hear(['$a', '$b', '$c'])
  expect(ids()).toEqual(['$c', '$b', '$a'])
  expect(changed).toHaveBeenCalled()
  hear(['$c', '$c'])
  expect(ids(), 'once each').toEqual(['$c'])
})

it('is the same list until something in it changes', async () => {
  const {pins, words} = setUp()
  pins.watch(ROOM)
  await settled()
  const before = pins.list(ROOM)
  expect(pins.list(ROOM)).toBe(before)
  words.set('$a', {text: '', state: 'gone'})
  expect(pins.list(ROOM)).not.toBe(before)
})

it('follows a room once however many look, and until none does', async () => {
  const {pins, ids, subscribePins, unsubscribe} = setUp()
  const stops = [pins.watch(ROOM), pins.watch(ROOM)]
  await settled()
  expect(subscribePins).toHaveBeenCalledTimes(1)
  stops[0]()
  stops[0]()
  await settled()
  expect(unsubscribe, 'the other one still looks').not.toHaveBeenCalled()
  stops[1]()
  await settled()
  expect(unsubscribe).toHaveBeenCalledTimes(1)
  expect(ids(), 'still there for the next look').toEqual(['$b', '$a'])
  pins.watch(ROOM)
  expect(subscribePins).toHaveBeenCalledTimes(2)
})

it('offers to pin what was sent and isn’t pinned', async () => {
  const {pins} = setUp()
  const offers = (...given: Parameters<typeof message>) => [pins.canPin(message(...given)), pins.isPinned(message(...given))]
  expect(offers('$c'), 'not known yet').toEqual([false, false])
  pins.watch(ROOM)
  await settled()
  expect(offers('$c')).toEqual([true, false])
  expect(offers('$a')).toEqual([false, true])
  expect(offers('$c', {kind: 'deleted'})).toEqual([false, false])
  expect(offers('$a', {kind: 'deleted'})).toEqual([false, true])
  expect(offers(null, {status: 'sending'})).toEqual([false, false])
  expect(offers('$c', {roomId: '!other:x'})).toEqual([false, false])
})

it('offers it only to who may, also when that changes', async () => {
  const {pins, lets, emit, gap} = setUp({mayPin: false})
  const offers = () => [pins.canPin(message('$c')), pins.mayChange(ROOM)]
  pins.watch(ROOM)
  await settled()
  expect(offers()).toEqual([false, false])
  lets(true)
  emit({type: 'timeline_diff', subscription: 7, diffs: [{op: 'push_back', value: {content: {kind: 'state_event', event_type: 'm.room.power_levels'}}}]})
  await settled()
  expect(offers()).toEqual([true, true])
  lets(false)
  gap()
  await settled()
  expect(offers(), 'the change can be in what was left out').toEqual([false, false])
})

it('doesn’t lose one of two that are pinned right after each other', async () => {
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
  const {pins, hear, setPinned, server} = setUp({pinned: []})
  pins.watch(ROOM)
  await vi.advanceTimersByTimeAsync(0)
  const both = Promise.all([pins.pin(message('$a')), pins.pin(message('$b'))])
  await vi.advanceTimersByTimeAsync(1000)
  expect(setPinned, 'the engine sends the whole list, and doesn’t know the first one yet').toHaveBeenCalledTimes(1)
  hear()
  await vi.advanceTimersByTimeAsync(1000)
  hear()
  await vi.advanceTimersByTimeAsync(1000)
  await both
  expect(server()).toEqual(['$a', '$b'])
})

it('says when it didn’t work, and the next one goes on', async () => {
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
  const {pins, setPinned, hear, ids} = setUp()
  pins.watch(ROOM)
  await vi.advanceTimersByTimeAsync(0)
  setPinned.mockRejectedValueOnce(refusal(403))
  setPinned.mockReturnValueOnce(new Promise(() => {}))
  const results = Promise.allSettled([pins.pin(message('$c')), pins.unpin({roomId: ROOM, eventId: '$a'}), pins.unpin({roomId: ROOM, eventId: '$a'})])
  await vi.advanceTimersByTimeAsync(31_000)
  hear()
  await vi.advanceTimersByTimeAsync(1000)
  const [refused, silent, done] = await results
  expect(refused.status).toBe('rejected')
  expect((silent as PromiseRejectedResult).reason.message).toMatch(/server doesn’t answer/)
  expect(done.status).toBe('fulfilled')
  expect(ids()).toEqual(['$b'])
})

it('does nothing the second time', async () => {
  const {pins, setPinned} = setUp()
  pins.watch(ROOM)
  await settled()
  await pins.pin(message('$a'))
  await pins.unpin({roomId: ROOM, eventId: '$c'})
  expect(setPinned).not.toHaveBeenCalled()
})
