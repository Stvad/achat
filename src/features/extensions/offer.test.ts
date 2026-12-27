import {expect, it, vi} from 'vitest'
import type {ChatApi, RoomExtension} from '@/chat/api'
import {offer} from './offer'

const ROOM = '!a:x'
const code = (name: string, more = '') => `/** @name ${name} */${more}`
/** A conversation with these, by id. Null for one whose code can't be read. */
const setUp = (sources: Record<string, string | null>, {change = true, says = true} = {}) => {
  const put = vi.fn(async () => {})
  const ask = vi.fn<(question: string) => boolean>(() => says)
  const chat = {
    roomSettings: {allowed: async () => ({change})},
    roomExtensions: {
      current: async () => Object.keys(sources).map((id): RoomExtension => ({id, eventId: `$${id}`, addedBy: '@ann:x'})),
      load: async (_: string, {id}: RoomExtension) => {
        if (sources[id] === null) throw new Error('Its code can’t be read.')
        return {source: sources[id]}
      },
      put,
    },
  } as unknown as Pick<ChatApi, 'roomSettings' | 'roomExtensions'>
  return {put, ask, offer: (source: string) => offer(chat, {id: ROOM, name: 'Lunch'}, {name: 'Links', source}, ask)}
}

it('adds it to a conversation that has none with its name, also if the code of another one can’t be read', async () => {
  const {put, ask, offer} = setUp({x: code('Other'), y: null})
  await offer(code('Links'))
  expect(put).toHaveBeenCalledExactlyOnceWith(ROOM, {name: 'Links', source: code('Links')}, undefined)
  expect(ask.mock.calls[0][0]).toBe('Send the code of “Links” to “Lunch”? Everyone there can look at it and turn it on for themselves.')
})

it('puts it in the place of the one with its name, and says so first', async () => {
  const {put, ask, offer} = setUp({x: code('Other'), y: code('Links')})
  await offer(code('Links', 'better'))
  expect(ask.mock.calls[0][0]).toContain('takes the place of the one with this name')
  expect(put).toHaveBeenCalledExactlyOnceWith(ROOM, {name: 'Links', source: code('Links', 'better')}, 'y')
})

it('doesn’t choose between several with its name', async () => {
  const {put, offer} = setUp({x: code('Links', '1'), y: code('Links', '2')})
  await offer(code('Links', '3'))
  expect(put.mock.calls[0]).toEqual([ROOM, {name: 'Links', source: code('Links', '3')}, undefined])
})

it('sends nothing if the person says no, if exactly this is there already, or if they may not', async () => {
  const no = setUp({}, {says: false})
  await no.offer(code('Links'))
  expect(no.put).not.toHaveBeenCalled()
  const same = setUp({x: `${code('Links')}\n`})
  await expect(same.offer(code('Links'))).rejects.toThrow('“Lunch” has exactly this one already.')
  const may = setUp({}, {change: false})
  await expect(may.offer(code('Links'))).rejects.toThrow('Only someone who may change “Lunch” for everyone can offer it there.')
  for (const {ask, put} of [same, may]) expect([ask.mock.calls, put.mock.calls]).toEqual([[], []])
})
