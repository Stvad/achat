import {beforeEach, expect, it, vi} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import type {DeliveryNews} from '@/engine/uploads'
import type {Message} from './api'
import type {ChatCore} from './core'
import {addressOf, createDeliveries} from './deliveries'
import {fakeEngine, item} from './engine.testing'
import {toMessage} from './message'
import {forgetUploadNotes, readUploadNotes} from './uploadNotes'
import {forgetUploadSpeed, usualUploadSpeed} from './uploadSpeed'

const film = (address: string, over: object = {}) => item(address, {is_own: true, content: {kind: 'video', filename: 'film.mp4', source: JSON.stringify({file: {url: address, iv: 'i'}})}, ...over})
const [ONE, TWO] = ['mxc://x/one', 'mxc://x/two']
const start = (items: TimelineItemView[], original: object = {}) => {
  const sendRawEvent = vi.fn(async () => '$new')
  const {engine, tellOfUpload} = fakeEngine({messages: {sendRawEvent}, timeline: {eventSource: async () => ({source: JSON.stringify({content: original})})}})
  const calls = {dropDelivery: vi.fn(async () => {}), sendAgain: vi.fn(async () => 'mxc://x/again')}
  Object.assign(engine, calls)
  const read = (roomId: string, one: TimelineItemView) => toMessage(one, roomId, '@me:x')
  const remove = vi.fn(async () => {})
  const changed = vi.fn(async () => {})
  const {api, deleted} = createDeliveries({engine, onDispose: () => {}, changed} as unknown as ChatCore, {itemsIn: roomId => (roomId === 'a' ? items : []), read, remove})
  const tell = (address: string, state: 'going' | 'lost' | 'sent' | 'failed', sent = 0, status: number | null = null) =>
    tellOfUpload({address, size: 4e6, sent, state, ...state !== 'going' && {status, sendMs: 1, answerMs: 9999}} as DeliveryNews)
  return {api, deleted, tell, remove, changed, sendRawEvent, ...calls, message: (at = 0) => read('a', items[at]) as Message}
}
beforeEach(async () => { await Promise.all([forgetUploadNotes(), forgetUploadSpeed()]) })

it.each([
  ['an encrypted file', JSON.stringify({file: {url: ONE}}), ONE], ['one that isn’t', ONE, ONE], ['one as JSON', JSON.stringify({url: ONE}), ONE],
  ['nonsense', '{', null], ['something else', JSON.stringify({file: 7}), null], ['nothing', undefined, null],
])('reads the address of %s', (_, source, address) => {
  expect(addressOf({content: {source}} as unknown as Message)).toBe(address)
})

it('says how far the file of a message is that’s out already', () => {
  const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
  const {api, tell, message, changed} = start([film(ONE), film(TWO)])
  expect(api.of(message())).toBeNull()
  tell(ONE, 'going', 4e6)
  expect(api.of(message())).toMatchObject({sent: 4e6, beganAt: 1000, allOutAt: 1000, isIn: false})
  expect(api.of(message(1))).toBeNull()
  now.mockReturnValue(2000)
  tell(ONE, 'failed')
  expect(api.of(message()), 'the next try begins from zero').toMatchObject({sent: 0, beganAt: 2000, allOutAt: null})
  tell(ONE, 'sent', 4e6, 200)
  expect(api.of(message())?.isIn).toBe(true)
  expect(changed).toHaveBeenCalledTimes(3)
  expect(usualUploadSpeed()).toBe(400_000)
  expect(readUploadNotes()).toMatchObject([{size: 4e6, tries: 2, end: 'sent'}])
  now.mockRestore()
})

it('says nothing of somebody else’s, who can name any address', () => {
  const {api, tell, message} = start([film(ONE, {is_own: false})])
  tell(ONE, 'going')
  expect(api.of(message())).toBeNull()
  tell(ONE, 'lost', 0, 403)
  expect(api.lost('a')).toEqual([])
})

it('names those that the server won’t take any more', () => {
  const {api, tell, message} = start([film(ONE, {event_id: null, send_state: {status: 'sending', progress: null}}), film(TWO)])
  tell(ONE, 'lost', 0, 403)
  expect(api.lost('a'), 'its message isn’t out yet').toEqual([])
  tell(TWO, 'going')
  tell(TWO, 'lost', 0, 403)
  expect(api.lost('a')).toMatchObject([{message: {eventId: `$${TWO}`}, status: 403}])
  expect([api.lost('b'), api.of(message(1))]).toEqual([[], null])
})

it('sends such a message anew, with the same key and place, and takes the first one away', async () => {
  const original = {msgtype: 'm.video', body: 'film.mp4', file: {url: ONE, iv: 'i'}, 'm.mentions': {user_ids: ['@b:x']}, 'm.relates_to': {rel_type: 'm.thread', event_id: '$t'}}
  const {api, tell, message, sendRawEvent, dropDelivery, remove} = start([film(ONE)], original)
  tell(ONE, 'lost')
  await api.sendAgain(message())
  expect(sendRawEvent).toHaveBeenCalledWith({room_id: 'a', event_type: 'm.room.message', content: {...original, file: {url: 'mxc://x/again', iv: 'i'}, 'm.mentions': {}}})
  expect(dropDelivery).toHaveBeenCalledWith(ONE)
  expect(remove).toHaveBeenCalledWith(message())
  expect(api.lost('a')).toEqual([])
})

it('sends nothing anew that isn’t yours, or isn’t lost', async () => {
  const {api, tell, message, sendAgain} = start([film(ONE), film(TWO, {is_own: false})])
  tell(ONE, 'going')
  tell(TWO, 'lost')
  await expect(api.sendAgain(message())).rejects.toThrow('isn’t lost')
  await expect(api.sendAgain(message(1))).rejects.toThrow('isn’t lost')
  expect(sendAgain).not.toHaveBeenCalled()
})

it('keeps the first one, and the file, if it can’t be sent anew', async () => {
  const {api, tell, message, sendAgain, dropDelivery, remove} = start([film(ONE)], {file: {url: ONE}})
  tell(ONE, 'lost')
  sendAgain.mockRejectedValue(new Error('No'))
  await expect(api.sendAgain(message())).rejects.toThrow('No')
  expect([dropDelivery.mock.calls, remove.mock.calls, api.lost('a').length]).toEqual([[], [], 1])
})

it('stops for a message that was deleted, and only for that', () => {
  const {deleted, tell, message, dropDelivery} = start([film(ONE), film(TWO), film(ONE, {is_own: false})])
  tell(ONE, 'going')
  deleted(message(1))
  deleted(message(2))
  expect(dropDelivery).not.toHaveBeenCalled()
  deleted(message())
  expect(dropDelivery).toHaveBeenCalledWith(ONE)
})
