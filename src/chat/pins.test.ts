import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {Message, Quote} from './api'
import type {ChatCore} from './core'
import {fakeEngine, refusal} from './engine.testing'
import {createPins} from './pins'

const ROOM = '!r:x'
const PINNED = 'm.room.pinned_events'
/** A room as its server has it, and an engine that hears of changes only when `hear` is called. */
const setUp = ({pinned = ['$a', '$b'] as unknown[], mayPin = true} = {}) => {
  let [server, heard, may]: [Record<string, unknown> | null, string[], boolean] = [{pinned}, pinned as string[], mayPin]
  const gaps: ((roomId: string) => void)[] = []
  const fullState = vi.fn(async (): Promise<unknown[]> => [{type: 'm.room.name', state_key: '', content: {name: 'x'}}, null, ...(server ? [{type: PINNED, state_key: '', content: server}] : [])])
  const sendEvent = vi.fn(async ({content}: {event_type: string; content: Record<string, unknown>}) => {
    server = content
    return '$event'
  })
  const unsubscribe = vi.fn(async () => null)
  const subscribePins = vi.fn(async () => ({subscription: 1, pins: {pinned_ids: heard, unread: 0, fresh_ids: []}}))
  const {engine, emit} = fakeEngine({timeline: {subscribePins, unsubscribe}, room_state: {fullState, sendEvent}, members: {permissions: async () => ({can_pin: may})}})
  const words = new Map<string, Partial<Quote>>()
  const changed = vi.fn(async () => {})
  const lookAgain = vi.fn()
  const pins = createPins({engine, changed, onGap: (act: (roomId: string) => void) => gaps.push(act), onDispose: () => {}} as unknown as ChatCore, {
    lookAgain, quotesOf: (_, ids) => ids.map(id => ({id, senderName: 'Bea', text: id, state: 'known', trustIssue: null, ...words.get(id)})),
  })
  return {
    pins, subscribePins, unsubscribe, sendEvent, fullState, emit, words, changed, lookAgain, gap: () => gaps.forEach(act => act(ROOM)),
    /** Somebody else's, which this device doesn't hear of by itself. */
    set: (now: Record<string, unknown> | null) => { server = now },
    hear: (now = server?.pinned as string[]) => {
      heard = now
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
  expect(lookAgain.mock.calls, 'the engine says so all the time').toEqual([[ROOM, ['$a', '$b']]])
  gap()
  expect(lookAgain).toHaveBeenCalledTimes(2)
  stop()
  gap()
  expect(lookAgain, 'nobody looks').toHaveBeenCalledTimes(2)
  pins.watch(ROOM)
  expect(lookAgain, 'opened again').toHaveBeenCalledTimes(3)
})

describe('a change', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const start = async (...how: Parameters<typeof setUp>) => {
    const all = setUp(...how)
    all.pins.watch(ROOM)
    await vi.advanceTimersByTimeAsync(0)
    return all
  }
  const pass = () => vi.advanceTimersByTimeAsync(11_000)

  it('keeps what somebody else changed that this device hasn’t heard of', async () => {
    const {pins, set, server} = await start()
    set({pinned: ['$b', '$theirs'], more: 1})
    void pins.pin(message('$c'))
    await pass()
    expect(server()).toEqual({pinned: ['$b', '$theirs', '$c'], more: 1})
    void pins.unpin({roomId: ROOM, eventId: '$b'})
    await pass()
    expect(server()).toEqual({pinned: ['$theirs', '$c'], more: 1})
    void pins.pin(message('$a'))
    await pass()
    expect(server(), 'here it still looks pinned').toEqual({pinned: ['$theirs', '$c', '$a'], more: 1})
  })

  it('waits for the one before', async () => {
    const {pins, server, sendEvent} = await start({pinned: []})
    let answer: (id: string) => void
    sendEvent.mockReturnValueOnce(new Promise(resolve => { answer = resolve }))
    void pins.pin(message('$a'))
    void pins.pin(message('$b'))
    await pass()
    expect(sendEvent).toHaveBeenCalledTimes(1)
    answer!('$event')
    await pass()
    expect(sendEvent).toHaveBeenCalledTimes(2)
    expect(server()).toEqual({pinned: ['$b']})
  })

  it('is done once it shows, or right away where nobody looks', async () => {
    const {pins, hear} = await start()
    const done = vi.fn()
    void pins.pin(message('$c')).then(done)
    await vi.advanceTimersByTimeAsync(2000)
    expect(done).not.toHaveBeenCalled()
    hear()
    await vi.advanceTimersByTimeAsync(500)
    expect(done).toHaveBeenCalledTimes(1)
    void setUp().pins.pin(message('$c')).then(done)
    await vi.advanceTimersByTimeAsync(0)
    expect(done).toHaveBeenCalledTimes(2)
  })

  it('makes a list of a missing or odd one', async () => {
    for (const odd of [null, {}, {pinned: 'x'}, {pinned: [3, null, 'nonsense', {}]}]) {
      const {pins, set, server} = await start()
      set(odd)
      void pins.pin(message('$c'))
      await pass()
      expect(server()).toEqual({pinned: ['$c']})
    }
  })

  it('that’s there already sends nothing', async () => {
    const {pins, sendEvent} = await start()
    await pins.pin(message('$a'))
    await pins.unpin({roomId: ROOM, eventId: '$c'})
    expect(sendEvent).not.toHaveBeenCalled()
  })

  it('says when it didn’t work, and the next one goes on', async () => {
    const {pins, sendEvent, fullState, server} = await start()
    sendEvent.mockRejectedValueOnce(refusal(403))
    const never = () => new Promise<never>(() => {})
    const results = Promise.allSettled(['$c', '$d', '$e', '$f', '$g'].map(id => pins.pin(message(id))))
    await vi.advanceTimersByTimeAsync(0)
    fullState.mockImplementationOnce(never)
    sendEvent.mockImplementationOnce(never)
    await vi.advanceTimersByTimeAsync(90_000)
    const why = (await results).map(result => (result.status === 'rejected' ? (result.reason as Error).message : ''))
    expect(why).toEqual([expect.stringMatching(/./), '', expect.stringMatching(/nothing was changed/), expect.stringMatching(/isn’t known whether/), ''])
    expect(server()).toEqual({pinned: ['$a', '$b', '$d', '$g']})
  })
})
