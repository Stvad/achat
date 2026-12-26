import {describe, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createRoomData} from './roomData'

const ROOM = '!a:x'
const TYPE = 'dev.achat.room.links'

const start = (over: Record<string, (params: never) => unknown> = {}) => {
  let content: unknown = null
  const event = vi.fn(async () => content)
  const fullState = vi.fn(async (): Promise<unknown[]> => [{type: 'm.room.name', state_key: '', content: {name: 'x'}}, {type: TYPE, state_key: 'x', content: {v: 'no'}}, {type: TYPE, state_key: '', content}])
  const sendEvent = vi.fn(async (params: {content: unknown}) => { content = params.content })
  const {engine, emit} = fakeEngine({
    room_state: {event, sendEvent, fullState, ...over},
  })
  const changed = vi.fn(async () => {})
  return {
    data: createRoomData({engine, changed, onDispose: () => {}} as unknown as ChatCore), changed, event, fullState, sendEvent, emit,
    unheard: (next: unknown) => { content = next },
    others: (next: unknown, room = ROOM) => {
      content = next
      emit({type: 'room_list_diff', diffs: [{op: 'set', index: 0, value: {room_id: room}}]})
    },
  }
}
const settle = () => new Promise(resolve => setTimeout(resolve))

it('reads once what a room has, and says when it’s known', async () => {
  const {data, changed, event, others} = start()
  others({repository: 'a/b'})
  expect(event, 'nobody asked about this room').not.toHaveBeenCalled()
  expect(data.read(ROOM, 'links')).toBeNull()
  await settle()
  expect(changed).toHaveBeenCalledOnce()
  const known = data.read(ROOM, 'links')
  expect(known).toEqual({repository: 'a/b'})
  expect(data.read(ROOM, 'links')).toBe(known)
  expect(event).toHaveBeenCalledExactlyOnceWith({room_id: ROOM, event_type: 'dev.achat.room.links', state_key: ''})
})

it('follows what others change, and is quiet when nothing did', async () => {
  const {data, changed, event, others} = start()
  data.read(ROOM, 'links')
  await settle()
  others({on: true}, '!other:x')
  await settle()
  expect(event).toHaveBeenCalledOnce()
  others({on: true})
  await settle()
  expect(data.read(ROOM, 'links')).toEqual({on: true})
  others({on: true})
  await settle()
  expect(changed).toHaveBeenCalledOnce()
  others({})
  await settle()
  expect(data.read(ROOM, 'links'), 'state can’t be deleted, so nothing is an empty one').toBeNull()
})

it.each([[null], ['text'], [[1]], [7]])('takes %j from someone else for nothing', async content => {
  const {data, others} = start()
  others(content)
  data.read(ROOM, 'links')
  await settle()
  expect(data.read(ROOM, 'links')).toBeNull()
})

it('keeps the newest answer when an older one is slower', async () => {
  const answers: ((content: unknown) => void)[] = []
  const {data, others} = start({event: () => new Promise(resolve => answers.push(resolve))})
  data.read(ROOM, 'links')
  others(null)
  answers[1]({v: 'new'})
  answers[0]({v: 'old'})
  await settle()
  expect(data.read(ROOM, 'links')).toEqual({v: 'new'})
})

it('tries again after it couldn’t read', async () => {
  const event = vi.fn().mockRejectedValueOnce(new Error('no')).mockResolvedValue({v: 1})
  const {data, others} = start({event})
  data.read(ROOM, 'links')
  await settle()
  others(null)
  await settle()
  expect(data.read(ROOM, 'links')).toEqual({v: 1})
})

it('saves, and shows it without waiting for the server to repeat it', async () => {
  const {data, sendEvent} = start()
  await data.save(ROOM, 'links', {v: 1})
  expect(sendEvent).toHaveBeenCalledWith({room_id: ROOM, event_type: 'dev.achat.room.links', state_key: '', content: {v: 1}})
  expect(data.read(ROOM, 'links')).toEqual({v: 1})
  await data.save(ROOM, 'links', null)
  expect(data.read(ROOM, 'links')).toBeNull()
})

it('keeps what it saved when an answer from before comes late', async () => {
  let answer: (content: unknown) => void
  const {data} = start({event: () => new Promise(resolve => { answer = resolve })})
  data.read(ROOM, 'links')
  await data.save(ROOM, 'links', {v: 'mine'})
  answer!(null)
  await settle()
  expect(data.read(ROOM, 'links')).toEqual({v: 'mine'})
})

describe('after a gap in what the engine heard', () => {
  /** The engine goes on giving the answer from before. */
  const startWithGap = async () => {
    const all = start({event: async () => ({v: 'before'})})
    all.unheard({v: 'after'})
    all.data.read(ROOM, 'links')
    await settle()
    return all
  }
  const GAPS: [string, object[]][] = [
    ['the connection comes back', [{type: 'sync_status', state: 'offline'}, {type: 'sync_status', state: 'syncing'}, {type: 'sync_status', state: 'live'}]],
    ['a conversation starts over', [{type: 'timeline_diff', diffs: [{op: 'clear'}, {op: 'push_back', value: {}}]}]],
  ]

  it.each(GAPS)('asks the server again when %s, once and only for what’s looked at', async (_, events) => {
    const {data, emit, changed, fullState, others} = await startWithGap()
    changed.mockClear()
    events.forEach(emit)
    expect(changed, 'so that what’s on the screen asks').toHaveBeenCalledOnce()
    expect(fullState).not.toHaveBeenCalled()
    data.read(ROOM, 'links')
    data.read(ROOM, 'links')
    await settle()
    expect(fullState).toHaveBeenCalledOnce()
    expect(data.read(ROOM, 'links')).toEqual({v: 'after'})
    others({v: 'after'}) // an ordinary message
    await settle()
    expect(data.read(ROOM, 'links'), 'the engine’s old answer is no news').toEqual({v: 'after'})
  })

  it('keeps what it has if the server doesn’t answer, and is content with being connected all along', async () => {
    const {data, emit} = start({event: async () => ({v: 1}), fullState: async () => { throw new Error('no') }})
    data.read(ROOM, 'links')
    await settle()
    GAPS[1][1].forEach(emit)
    data.read(ROOM, 'links')
    await settle()
    expect(data.read(ROOM, 'links')).toEqual({v: 1})
    const {data: quiet, emit: tell, fullState} = await startWithGap()
    tell({type: 'sync_status', state: 'live'})
    tell({type: 'timeline_diff', diffs: [{op: 'push_back', value: {}}]})
    quiet.read(ROOM, 'links')
    expect(fullState).not.toHaveBeenCalled()
  })
})
