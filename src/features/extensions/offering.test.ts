import {expect, it, vi} from 'vitest'
import type {RoomExtension} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import type {Extensions} from '@/app/context'
import {createHash} from 'node:crypto'
import {readClaims} from '../../../shared/extension'
import {lookIn, offer} from './offering'

const ROOM = {id: '!a:x', name: 'Lunch'}
const code = (name: string, more = '') => `/** @name ${name} */${more}`
/** A conversation with these, by id. Null for one whose code can't be read. */
const setUp = (sources: Record<string, string | null>, {change = true, mine = false} = {}) => {
  const put = vi.fn(async (_: string, __: unknown, id = 'new') => ({id, eventId: '$sent', addedBy: '@me:x'}))
  const found = (id: string) => {
    const source = sources[id]
    if (source === null) throw new Error('achat can’t read its code.')
    return {source, name: readClaims(source).name, hash: createHash('sha256').update(source).digest('hex'), size: source.length, writtenBy: 'Bob', writer: {id: '@bob:x', mine}}
  }
  const load = vi.fn(async (_: string, {id}: RoomExtension) => found(id))
  const chat = standIn({
    roomExtensions: {
      mayChange: async () => change,
      current: vi.fn(async () => Object.keys(sources).map((id): RoomExtension => ({id, eventId: `$${id}`, addedBy: '@bob:x'}))),
      look: async (_: string, {id}: RoomExtension) => found(id), load, isLost,
      put,
    },
  })
  return {put, load, chat, sources, look: (source: string) => lookIn(chat, ROOM, {name: 'Links', source})}
}

/** What the person has and decides. */
const makeMine = () => {
  const turnOn = vi.fn(async () => {})
  return {turnOn, extensions: {own: {ofRooms: {turnOn}}} as unknown as Pick<Extensions, 'own'>}
}
const isLost = vi.fn(async () => false)

it('finds the one with its name, and whose that is', async () => {
  expect(await setUp({x: code('Other'), y: code('Links')}).look(code('Links', 'better'))).toMatchObject({before: {id: 'y', by: 'Bob'}, unread: 0})
  expect(await setUp({y: code('Links')}, {mine: true}).look(code('Links', 'better'))).toMatchObject({before: {id: 'y', by: null}})
  expect(await setUp({x: code('Other')}).look(code('Links'))).toMatchObject({before: null, several: [], unread: 0})
})

it('finds it in whichever capitals', async () => {
  expect(await setUp({y: code('LINKS')}).look(code('Links', 'better'))).toMatchObject({before: {id: 'y', by: 'Bob'}})
})

it('doesn’t choose between several with its name, and says how many it couldn’t read', async () => {
  const {look, chat, put} = setUp({x: code('Links', '1'), y: code('Links', '2'), z: null})
  const there = await look(code('Links', '3'))
  expect(there).toMatchObject({before: null, several: [{id: 'x', by: 'Bob'}, {id: 'y', by: 'Bob'}], unread: 1})
  await expect(offer(chat, makeMine().extensions, ROOM, {name: 'Links', source: code('Links', '3')}, there)).rejects.toThrow('Choose first which one this replaces.')
  expect(put).not.toHaveBeenCalled()
})

it('takes the one that’s there if it’s exactly this one, also for somebody who may not change what the conversation has', async () => {
  const {put, chat, look} = setUp({x: `${code('Links')}\n`}, {change: false})
  const there = await look(code('Links'))
  expect(there).toMatchObject({same: {source: `${code('Links')}\n`}, before: null, several: []})
  const {extensions, turnOn} = makeMine()
  await offer(chat, extensions, ROOM, {name: 'Links', source: code('Links')}, there)
  expect(put).not.toHaveBeenCalled()
  expect(turnOn).toHaveBeenCalledExactlyOnceWith(ROOM.id, there.all[0], `${code('Links')}\n`, {from: undefined, version: undefined, isNext: false})
})

it('sends it anew if the server has lost the file of the one that’s there', async () => {
  isLost.mockResolvedValueOnce(true)
  expect(await setUp({x: code('Links')}).look(code('Links'))).toMatchObject({same: null, before: {id: 'x', by: 'Bob'}})
  isLost.mockRejectedValueOnce(new Error('The server doesn’t say.'))
  expect(await setUp({x: code('Links')}).look(code('Links'))).toMatchObject({same: {source: code('Links')}})
})

it('says why if they may not, or if nobody answers', async () => {
  await expect(setUp({}, {change: false}).look(code('Links'))).rejects.toThrow('You can’t change extensions in “Lunch”.')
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
  const offered = code2
  const {extensions, turnOn} = makeMine()
  const there = await look(offered.source)
  await offer(chat, extensions, ROOM, offered, there)
  expect(put).toHaveBeenCalledExactlyOnceWith(ROOM.id, code2, 'y', there.all, {})
  expect(turnOn).toHaveBeenCalledExactlyOnceWith(ROOM.id, {id: 'y', eventId: '$sent', addedBy: '@me:x'}, offered.source, {from: undefined, version: undefined, isNext: true})
  sources.z = code('Links', 'another')
  await expect(offer(chat, extensions, ROOM, offered, there)).rejects.toThrow('The extensions in this chat just changed, so nothing was sent.')
  expect(put).toHaveBeenCalledOnce()
})

it('fetches only the code of those with its name, which can be large files', async () => {
  const {look, load} = setUp({x: code('Other'), y: code('Links'), z: code('Another')})
  await look(code('Links', 'better'))
  expect(load.mock.calls.map(([, {id}]) => id)).toEqual(['y'])
})
