import {expect, it, onTestFinished, vi} from 'vitest'
import type {Message, Quote} from './api'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createPins} from './pins'

const ROOM = '!r:x'
const setUp = ({pinned = ['$a', '$b'], mayPin = true} = {}) => {
  let may = mayPin
  const room = {room_id: ROOM, is_tombstoned: false}
  const gaps: ((roomId: string) => void)[] = []
  const setPinned = vi.fn(async (): Promise<string[]> => [])
  const unsubscribe = vi.fn(async () => null)
  const subscribePins = vi.fn(async () => ({subscription: 1, pins: {pinned_ids: pinned, unread: 0, fresh_ids: []}}))
  const {engine, emit} = fakeEngine({timeline: {subscribePins, unsubscribe, setPinned}, members: {permissions: async () => ({can_pin: may})}})
  const words = new Map<string, Partial<Quote>>()
  const changed = vi.fn(async () => {})
  const lookAgain = vi.fn()
  const pins = createPins({engine, changed, rooms: () => [room], onGap: (act: (roomId: string) => void) => gaps.push(act), onDispose: () => {}} as unknown as ChatCore, {
    lookAgain, quotesOf: (_, ids) => ids.map(id => ({id, senderName: 'Bea', text: id, state: 'known', trustIssue: null, ...words.get(id)})),
  })
  return {
    pins, subscribePins, unsubscribe, setPinned, emit, words, changed, lookAgain, gap: () => gaps.forEach(act => act(ROOM)),
    hear: (now: string[]) => emit({type: 'pinned_view_diff', subscription: 1, changes: [{op: 'pins', pins: {pinned_ids: now, unread: 0, fresh_ids: []}}]}),
    close: () => { room.is_tombstoned = true },
    lets: (now: boolean) => { may = now },
    ids: () => pins.list(ROOM)?.map(({id}) => id),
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

it('offers nothing in a chat that was closed for a newer one', async () => {
  const {pins, close} = setUp()
  pins.watch(ROOM)
  await settled()
  expect([pins.canPin(message('$c')), pins.mayChange(ROOM)]).toEqual([true, true])
  close()
  expect([pins.canPin(message('$c')), pins.mayChange(ROOM)]).toEqual([false, false])
  expect(pins.isPinned(message('$a')), 'what’s pinned still shows').toBe(true)
})

it('looks again at what it has when it’s opened, after a gap, and once the history is unlocked', async () => {
  const {pins, lookAgain, gap, emit} = setUp()
  const unlocked = (is: boolean) => emit({type: 'encryption_status', status: {backup_unlocked: is}})
  const stop = pins.watch(ROOM)
  await settled()
  lookAgain.mockClear()
  unlocked(false)
  expect(lookAgain).not.toHaveBeenCalled()
  unlocked(true)
  unlocked(true)
  expect(lookAgain.mock.calls, 'the engine says so all the time').toEqual([[ROOM, ['$b', '$a']]])
  gap()
  expect(lookAgain).toHaveBeenCalledTimes(2)
  stop()
  gap()
  expect(lookAgain, 'nobody looks').toHaveBeenCalledTimes(2)
  pins.watch(ROOM)
  expect(lookAgain, 'opened again').toHaveBeenCalledTimes(3)
})

it('looks again only at the newest, however many are pinned', async () => {
  const many = Array.from({length: 1400}, (_, i) => `$${i}`)
  const {pins, lookAgain, gap} = setUp({pinned: many})
  pins.watch(ROOM)
  await settled()
  gap()
  expect(lookAgain).toHaveBeenLastCalledWith(ROOM, ['$1399', '$1398', '$1397', '$1396', '$1395'])
})

it('leaves a change to the engine, and says when that didn’t work or never ends', async () => {
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
  const {pins, setPinned} = setUp()
  await pins.pin(message('$c'))
  await pins.unpin({roomId: ROOM, eventId: '$a'})
  expect(setPinned.mock.calls).toEqual([[{room_id: ROOM, event_id: '$c', pinned: true}], [{room_id: ROOM, event_id: '$a', pinned: false}]])
  setPinned.mockRejectedValueOnce(new Error('no'))
  await expect(pins.pin(message('$c'))).rejects.toThrow('no')
  setPinned.mockReturnValueOnce(new Promise(() => {}))
  const never = expect(pins.pin(message('$c'))).rejects.toThrow('isn’t known whether')
  await vi.advanceTimersByTimeAsync(60_000)
  await never
})
