import {expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createShared} from './shared'

const ROOM = '!a:x'
const levels = {state_default: 50, events: {}}

const start = (over: Record<string, (params: never) => unknown> = {}, power = {level: 50, levels: levels as object}) => {
  let content: unknown = null
  const event = vi.fn(async () => content)
  const sendEvent = vi.fn(async (params: {content: unknown}) => { content = params.content })
  const {engine, emit} = fakeEngine({
    room_state: {event, sendEvent, ...over},
    members: {permissions: async () => ({own_power_level: power.level}), powerLevels: async () => power.levels},
  })
  const changed = vi.fn(async () => {})
  return {
    shared: createShared({engine, changed, onDispose: () => {}} as unknown as ChatCore), changed, event, sendEvent,
    others: (next: unknown, room = ROOM) => {
      content = next
      emit({type: 'room_list_diff', diffs: [{op: 'set', index: 0, value: {room_id: room}}]})
    },
  }
}
const settle = () => new Promise(resolve => setTimeout(resolve))

it('reads once what a room has, and says when it’s known', async () => {
  const {shared, changed, event, others} = start()
  others({repository: 'a/b'})
  expect(event, 'nobody asked about this room').not.toHaveBeenCalled()
  expect(shared.read(ROOM, 'links')).toBeNull()
  await settle()
  expect(changed).toHaveBeenCalledOnce()
  const known = shared.read(ROOM, 'links')
  expect(known).toEqual({repository: 'a/b'})
  expect(shared.read(ROOM, 'links')).toBe(known)
  expect(event).toHaveBeenCalledExactlyOnceWith({room_id: ROOM, event_type: 'dev.achat.room.links', state_key: ''})
})

it('follows what others change, and is quiet when nothing did', async () => {
  const {shared, changed, event, others} = start()
  shared.read(ROOM, 'links')
  await settle()
  others({on: true}, '!other:x')
  await settle()
  expect(event).toHaveBeenCalledOnce()
  others({on: true})
  await settle()
  expect(shared.read(ROOM, 'links')).toEqual({on: true})
  others({on: true})
  await settle()
  expect(changed).toHaveBeenCalledOnce()
  others({})
  await settle()
  expect(shared.read(ROOM, 'links'), 'state can’t be deleted, so nothing is an empty one').toBeNull()
})

it.each([[null], ['text'], [[1]], [7]])('takes %j from someone else for nothing', async content => {
  const {shared, others} = start()
  others(content)
  shared.read(ROOM, 'links')
  await settle()
  expect(shared.read(ROOM, 'links')).toBeNull()
})

it('keeps the newest answer when an older one is slower', async () => {
  const answers: ((content: unknown) => void)[] = []
  const {shared, others} = start({event: () => new Promise(resolve => answers.push(resolve))})
  shared.read(ROOM, 'links')
  others(null)
  answers[1]({v: 'new'})
  answers[0]({v: 'old'})
  await settle()
  expect(shared.read(ROOM, 'links')).toEqual({v: 'new'})
})

it('tries again after it couldn’t read', async () => {
  const event = vi.fn().mockRejectedValueOnce(new Error('no')).mockResolvedValue({v: 1})
  const {shared, others} = start({event})
  shared.read(ROOM, 'links')
  await settle()
  others(null)
  await settle()
  expect(shared.read(ROOM, 'links')).toEqual({v: 1})
})

it('saves, and shows it without waiting for the server to repeat it', async () => {
  const {shared, sendEvent} = start()
  await shared.save(ROOM, 'links', {v: 1})
  expect(sendEvent).toHaveBeenCalledWith({room_id: ROOM, event_type: 'dev.achat.room.links', state_key: '', content: {v: 1}})
  expect(shared.read(ROOM, 'links')).toEqual({v: 1})
  await shared.save(ROOM, 'links', null)
  expect(shared.read(ROOM, 'links')).toBeNull()
})

it('knows who may change it', async () => {
  const may = (level: number, own: object = levels) => start({}, {level, levels: own}).shared.maySave(ROOM, 'links')
  expect(await may(50)).toBe(true)
  expect(await may(49)).toBe(false)
  expect(await may(0, {state_default: 50, events: {'dev.achat.room.links': 0}})).toBe(true)
  expect(await may(50, {state_default: 50, events: {'dev.achat.room.links': 100}})).toBe(false)
})
