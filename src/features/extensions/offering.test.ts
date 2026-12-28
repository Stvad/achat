import {expect, it, vi} from 'vitest'
import type {RoomExtension} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import type {Extensions} from '@/app/context'
import {lookIn, offer} from './offering'

const ROOM = {id: '!a:x', name: 'Lunch'}
const code = (name: string, more = '') => `/** @name ${name} */${more}`
/** A conversation with these, by id. Null for one whose code can't be read. */
const setUp = (sources: Record<string, string | null>, {change = true, mine = false} = {}) => {
  const put = vi.fn(async (_: string, __: unknown, id = 'new') => ({id, eventId: '$sent', addedBy: '@me:x'}))
  const chat = standIn({
    roomExtensions: {
      mayChange: async () => change,
      current: vi.fn(async () => Object.keys(sources).map((id): RoomExtension => ({id, eventId: `$${id}`, addedBy: '@bob:x'}))),
      load: async (_: string, {id}: RoomExtension) => {
        if (sources[id] === null) throw new Error('Its code can’t be read.')
        return {source: sources[id], writtenBy: 'Bob', writer: {id: '@bob:x', mine}}
      },
      put,
    },
  })
  return {put, chat, sources, look: (source: string) => lookIn(chat, ROOM, {name: 'Links', source})}
}

/** What the person has and decides. */
const makeMine = () => {
  const [turnOn, turnOff, remove] = [vi.fn(async () => {}), vi.fn(), vi.fn()]
  return {turnOn, turnOff, remove, extensions: {own: {remove, ofRooms: {turnOn, turnOff}}} as unknown as Pick<Extensions, 'own'>}
}
const MINE = {id: 'mine', hash: 'hash'}

it('finds the one with its name, and whose that is', async () => {
  expect(await setUp({x: code('Other'), y: code('Links')}).look(code('Links', 'better'))).toMatchObject({before: {id: 'y', by: 'Bob'}, unread: 0})
  expect(await setUp({y: code('Links')}, {mine: true}).look(code('Links', 'better'))).toMatchObject({before: {id: 'y', by: null}})
  expect(await setUp({x: code('Other')}).look(code('Links'))).toMatchObject({before: null, isAnother: false, unread: 0})
})

it('doesn’t choose between several with its name, and says how many it couldn’t read', async () => {
  expect(await setUp({x: code('Links', '1'), y: code('Links', '2'), z: null}).look(code('Links', '3'))).toMatchObject({before: null, isAnother: true, unread: 1})
})

it('takes the one that’s there if it’s exactly this one, also for somebody who may not change what the conversation has', async () => {
  const {put, chat, look} = setUp({x: `${code('Links')}\n`}, {change: false})
  const there = await look(code('Links'))
  expect(there).toMatchObject({same: {source: `${code('Links')}\n`}, before: null, isAnother: false})
  const {extensions, turnOn} = makeMine()
  await offer(chat, extensions, ROOM, {name: 'Links', source: code('Links'), isOn: true, insteadOf: MINE}, there)
  expect(put).not.toHaveBeenCalled()
  expect(turnOn).toHaveBeenCalledExactlyOnceWith(ROOM.id, there.all[0], `${code('Links')}\n`, {insteadOf: MINE, from: undefined})
})

it('says why if they may not, or if nobody answers', async () => {
  await expect(setUp({}, {change: false}).look(code('Links'))).rejects.toThrow('You may not change which extensions “Lunch” has.')
  vi.useFakeTimers()
  const {chat, look} = setUp({})
  vi.mocked(chat.roomExtensions.current).mockReturnValue(new Promise(() => {}))
  const late = expect(look(code('Links'))).rejects.toThrow('The server didn’t answer in time.')
  await vi.runAllTimersAsync()
  await late
  vi.useRealTimers()
})

it('puts it in the place of that one, unless the conversation has something else by now', async () => {
  const {put, chat, sources, look} = setUp({y: code('Links')})
  const code2 = {name: 'Links', source: code('Links', 'better')}
  const offered = {...code2, isOn: true, insteadOf: MINE}
  const {extensions, turnOn} = makeMine()
  const there = await look(offered.source)
  await offer(chat, extensions, ROOM, offered, there)
  expect(put).toHaveBeenCalledExactlyOnceWith(ROOM.id, code2, 'y', there.all)
  expect(turnOn).toHaveBeenCalledExactlyOnceWith(ROOM.id, {id: 'y', eventId: '$sent', addedBy: '@me:x'}, offered.source, {insteadOf: MINE, from: undefined})
  sources.z = code('Links', 'another')
  await expect(offer(chat, extensions, ROOM, offered, there)).rejects.toThrow('changed meanwhile')
  expect(put).toHaveBeenCalledOnce()
})

it('leaves one off that was off, and asks nobody about their own', async () => {
  const {chat, look} = setUp({})
  const {extensions, turnOn, turnOff, remove} = makeMine()
  await offer(chat, extensions, ROOM, {name: 'Links', source: code('Links'), isOn: false, insteadOf: MINE}, await look(code('Links')))
  expect([turnOn, turnOff, remove].map(({mock}) => mock.calls)).toEqual([[], [[ROOM.id, expect.objectContaining({eventId: '$sent'})]], [['mine']]])
})
