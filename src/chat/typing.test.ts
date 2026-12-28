import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createTyping, TYPING_IN} from './typing'

const [ROOM, ONE, TWO] = ['!r:x', '$one', '$two']
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const setUp = ({people = ['@me:x', '@b:x'], send = async () => null, onList = () => {}}: {people?: string[]; send?: () => Promise<null>; onList?: () => void} = {}) => {
  const [sendToDevice, setTyping] = [vi.fn(send), vi.fn(async () => null)]
  const {engine, emit} = fakeEngine({messages: {setTyping}, widgets: {sendToDevice}, members: {list: async () => { onList(); return people.map(user_id => ({user_id})) }}})
  let isShared = true
  const changed = vi.fn(async () => {})
  const typing = createTyping({engine, userId: '@me:x', rooms: () => [{room_id: ROOM}], changed, onDispose: () => {}} as unknown as ChatCore, () => isShared)
  return {
    typing, sendToDevice, setTyping, changed,
    unshare: () => { isShared = false },
    emit,
    types: (...user_ids: string[]) => emit({type: 'typing', room_id: ROOM, user_ids}),
    says: (content: object, sender: unknown = '@b:x') => emit({type: 'widget_to_device', encrypted: false, event: {type: TYPING_IN, sender, content: {room_id: ROOM, at: Date.now(), ...content}}}),
  }
}

it('shows each person only where they type', () => {
  const {typing, types, says} = setUp()
  says({thread_id: ONE})
  types('@b:x', '@c:x')
  expect([null, ONE, TWO].map(place => typing.in(ROOM, place))).toEqual([['@c:x'], ['@b:x'], []])
  says({thread_id: null})
  expect([null, ONE].map(place => typing.in(ROOM, place))).toEqual([['@b:x', '@c:x'], []])
})

it('takes somebody whose app doesn’t say it, or no longer does, to be in the room', () => {
  const {typing, types, says} = setUp()
  types('@b:x')
  expect(typing.in(ROOM, null)).toEqual(['@b:x'])
  says({thread_id: ONE})
  expect(typing.in(ROOM, null)).toEqual([])
  vi.advanceTimersByTime(90_000)
  expect(typing.in(ROOM, null)).toEqual(['@b:x'])
})

it('ignores what was kept for long, and what makes no sense', () => {
  const {typing, types, says, changed, emit} = setUp()
  types('@b:x')
  changed.mockClear()
  says({thread_id: ONE, at: Date.now() - 3_600_000})
  says({thread_id: ONE, at: 'now'})
  says({thread_id: ONE, at: NaN})
  says({thread_id: ONE, room_id: '!other:x'})
  says({thread_id: ONE}, null)
  emit({type: 'widget_to_device', encrypted: false, event: {type: 'org.example.other', sender: '@b:x', content: {room_id: ROOM, thread_id: ONE, at: Date.now()}}})
  expect(changed).not.toHaveBeenCalled()
  says({thread_id: {}})
  expect(typing.in(ROOM, null)).toEqual(['@b:x'])
})

it('tells which thread first, and again only after a while or elsewhere', async () => {
  const {typing, sendToDevice, setTyping} = setUp()
  await typing.tell(ROOM, ONE, true)
  await typing.tell(ROOM, ONE, true)
  expect(sendToDevice).toHaveBeenCalledExactlyOnceWith({event_type: TYPING_IN, encrypted: false, messages: {'@b:x': {'*': {room_id: ROOM, thread_id: ONE, at: Date.now()}}}})
  expect(sendToDevice.mock.invocationCallOrder[0]).toBeLessThan(setTyping.mock.invocationCallOrder[0])
  vi.advanceTimersByTime(60_000)
  await typing.tell(ROOM, ONE, true)
  expect(sendToDevice).toHaveBeenCalledTimes(2)
  await typing.tell(ROOM, null, true)
  expect(sendToDevice).toHaveBeenLastCalledWith(expect.objectContaining({messages: {'@b:x': {'*': expect.objectContaining({thread_id: null})}}}))
})

it('says once after a start that it’s in the room, because the others may remember a thread', async () => {
  const {typing, sendToDevice} = setUp()
  await typing.tell(ROOM, null, true)
  vi.advanceTimersByTime(3_600_000)
  await typing.tell(ROOM, null, true)
  expect(sendToDevice).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({messages: {'@b:x': {'*': expect.objectContaining({thread_id: null})}}}))
})

it('says again where it is after one that failed, which can have arrived', async () => {
  let isDown = false
  const {typing, sendToDevice} = setUp({send: async () => { if (isDown) throw new Error('too late'); return null }})
  await typing.tell(ROOM, null, true)
  isDown = true
  await expect(typing.tell(ROOM, ONE, true)).rejects.toThrow('too late')
  isDown = false
  await typing.tell(ROOM, null, true)
  expect(sendToDevice).toHaveBeenCalledTimes(3)
})

it('tells one place after the other, and leaves out those already left', async () => {
  const arrive: (() => void)[] = []
  const {typing, setTyping, sendToDevice} = setUp({send: () => new Promise(resolve => arrive.push(() => resolve(null)))})
  const first = typing.tell(ROOM, ONE, true)
  await vi.waitFor(() => expect(arrive).toHaveLength(1))
  const others = [typing.tell(ROOM, TWO, true), typing.tell(ROOM, null, true)]
  await vi.advanceTimersByTimeAsync(10)
  expect(sendToDevice).toHaveBeenCalledTimes(1)
  arrive[0]()
  await vi.waitFor(() => expect(arrive).toHaveLength(2))
  arrive[1]()
  await Promise.all([first, ...others])
  expect(sendToDevice).toHaveBeenLastCalledWith(expect.objectContaining({messages: {'@b:x': {'*': expect.objectContaining({thread_id: null})}}}))
  expect(setTyping).toHaveBeenCalledExactlyOnceWith({room_id: ROOM, typing: true})
})

it('says nothing at all where it can’t say which thread', async () => {
  const failing = setUp({send: async () => { throw new Error('offline') }})
  await expect(failing.typing.tell(ROOM, ONE, true)).rejects.toThrow('offline')
  expect(failing.setTyping).not.toHaveBeenCalled()
  const crowded = setUp({people: Array.from({length: 52}, (_, i) => `@p${i}:x`)})
  await crowded.typing.tell(ROOM, ONE, true)
  expect(crowded.setTyping).not.toHaveBeenCalled()
  await crowded.typing.tell(ROOM, null, true)
  expect(crowded.setTyping, 'as before in the room').toHaveBeenCalledTimes(1)
  expect(crowded.sendToDevice).not.toHaveBeenCalled()
})

it('goes on in a thread when a pause in the room ends', async () => {
  const {typing, setTyping} = setUp()
  await typing.tell(ROOM, null, true)
  await typing.tell(ROOM, ONE, true)
  await typing.tell(ROOM, null, false)
  expect(setTyping).not.toHaveBeenCalledWith({room_id: ROOM, typing: false})
  await typing.tell(ROOM, ONE, false)
  expect(setTyping).toHaveBeenLastCalledWith({room_id: ROOM, typing: false})
})

it('doesn’t say that somebody types who has stopped, or stopped sharing it, meanwhile', async () => {
  for (const end of ['stop', 'unshare'] as const) {
    let arrive = () => {}
    const {typing, setTyping, sendToDevice, unshare} = setUp({send: () => new Promise(resolve => { arrive = () => resolve(null) })})
    const telling = typing.tell(ROOM, ONE, true)
    await vi.waitFor(() => expect(sendToDevice).toHaveBeenCalled())
    const stopping = end === 'stop' ? typing.tell(ROOM, ONE, false) : unshare()
    arrive()
    await Promise.all([telling, stopping])
    expect(setTyping).not.toHaveBeenCalledWith({room_id: ROOM, typing: true})
  }
})

it('says nothing to anybody who doesn’t share it', async () => {
  const {typing, sendToDevice, setTyping, unshare} = setUp()
  unshare()
  await typing.tell(ROOM, ONE, true)
  await typing.tell(ROOM, null, true)
  expect(sendToDevice).not.toHaveBeenCalled()
  expect(setTyping).not.toHaveBeenCalled()
})

it('doesn’t say where either, if sharing ended while it looked who is there', async () => {
  const {typing, sendToDevice, unshare} = setUp({onList: () => unshare()})
  await typing.tell(ROOM, ONE, true)
  expect(sendToDevice).not.toHaveBeenCalled()
})
