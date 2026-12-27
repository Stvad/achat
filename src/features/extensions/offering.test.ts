import {expect, it, vi} from 'vitest'
import type {ChatApi, RoomExtension} from '@/chat/api'
import {lookIn, offer} from './offering'

const ROOM = {id: '!a:x', name: 'Lunch'}
const code = (name: string, more = '') => `/** @name ${name} */${more}`
/** A conversation with these, by id. Null for one whose code can't be read. */
const setUp = (sources: Record<string, string | null>, {change = true, mine = false} = {}) => {
  const put = vi.fn(async () => {})
  const chat = {
    roomSettings: {allowed: async () => ({change})},
    roomExtensions: {
      current: vi.fn(async () => Object.keys(sources).map((id): RoomExtension => ({id, eventId: `$${id}`, addedBy: '@bob:x'}))),
      load: async (_: string, {id}: RoomExtension) => {
        if (sources[id] === null) throw new Error('Its code can’t be read.')
        return {source: sources[id], writtenBy: 'Bob', writer: {id: '@bob:x', mine}}
      },
      put,
    },
  } as unknown as Pick<ChatApi, 'roomSettings' | 'roomExtensions'>
  return {put, chat, sources, look: (source: string) => lookIn(chat, ROOM, {name: 'Links', source})}
}

it('finds the one with its name, and whose that is', async () => {
  expect(await setUp({x: code('Other'), y: code('Links')}).look(code('Links', 'better'))).toMatchObject({before: {id: 'y', by: 'Bob'}, unread: 0})
  expect(await setUp({y: code('Links')}, {mine: true}).look(code('Links', 'better'))).toMatchObject({before: {id: 'y', by: null}})
  expect(await setUp({x: code('Other')}).look(code('Links'))).toMatchObject({before: null, unread: 0})
})

it('doesn’t choose between several with its name, and says how many it couldn’t read', async () => {
  expect(await setUp({x: code('Links', '1'), y: code('Links', '2'), z: null}).look(code('Links', '3'))).toMatchObject({before: null, unread: 1})
})

it('says why if exactly this is there already, if they may not, or if nobody answers', async () => {
  await expect(setUp({x: `${code('Links')}\n`}).look(code('Links'))).rejects.toThrow('“Lunch” has exactly this one already.')
  await expect(setUp({}, {change: false}).look(code('Links'))).rejects.toThrow('Only someone who may change “Lunch” for everyone can offer it there.')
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
  const offered = {name: 'Links', source: code('Links', 'better')}
  const there = await look(offered.source)
  await offer(chat, ROOM, offered, there)
  expect(put).toHaveBeenCalledExactlyOnceWith(ROOM.id, offered, 'y')
  sources.z = code('Links', 'another')
  await expect(offer(chat, ROOM, offered, there)).rejects.toThrow('changed meanwhile')
  expect(put).toHaveBeenCalledOnce()
})
