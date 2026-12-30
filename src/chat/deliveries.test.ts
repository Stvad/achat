import {beforeEach, expect, it, vi} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import type {DeliveryNews, DeliveryPlace} from '@/engine/uploads'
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
  const [sendRawEvent, redact] = [vi.fn(async () => '$new'), vi.fn(async () => null)]
  const {engine, tellOfUpload} = fakeEngine({messages: {sendRawEvent, redact}, timeline: {eventSource: async () => ({source: JSON.stringify({content: original})})}})
  const calls = {dropDelivery: vi.fn(async () => {}), placeDelivery: vi.fn(async () => {}), sendAgain: vi.fn(async () => 'mxc://x/again')}
  Object.assign(engine, calls)
  const read = (roomId: string, one: TimelineItemView) => toMessage(one, roomId, '@me:x')
  const changed = vi.fn(async () => {})
  const {api, deleted, cancelled} = createDeliveries({engine, onDispose: () => {}, changed} as unknown as ChatCore, {itemsIn: roomId => (roomId === 'a' ? items : []), read})
  const tell = (address: string, state: 'going' | 'lost' | 'sent' | 'failed', sent = 0, status: number | null = 403, place?: DeliveryPlace) =>
    tellOfUpload({address, size: 4e6, sent, state, ...place && {place}, ...state !== 'going' && {status, sendMs: 1, answerMs: 9999}} as DeliveryNews)
  return {api, deleted, cancelled, tell, redact, changed, sendRawEvent, ...calls, message: (at = 0) => read('a', items[at]) as Message}
}
const place = (address: string, over: object = {}): DeliveryPlace => ({roomId: 'a', eventId: `$${address}`, threadId: null, name: 'film.mp4', caption: null, ...over})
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

it('names those that the server won’t take any more, by the message that has them', () => {
  const {api, tell, message, placeDelivery} = start([film(ONE, {event_id: null, send_state: {status: 'sending', progress: null}}), film(TWO)])
  tell(ONE, 'lost')
  expect([api.lost('a'), api.lost()], 'its message isn’t out yet').toEqual([[], [{address: ONE, status: 403, place: null}]])
  tell(TWO, 'going')
  tell(TWO, 'lost')
  expect(api.lost('a')).toEqual([{address: TWO, status: 403, place: place(TWO)}])
  expect([api.lost('b'), api.of(message(1))]).toEqual([[], null])
  expect(placeDelivery).toHaveBeenCalledExactlyOnceWith(TWO, place(TWO))
})

it('keeps with the file which message it’s for, as soon as that’s seen, and again when its caption was changed', () => {
  const items = [film(ONE)]
  const {api, tell, message, placeDelivery} = start(items)
  tell(ONE, 'going')
  api.of(message())
  api.of(message())
  expect(placeDelivery).toHaveBeenCalledExactlyOnceWith(ONE, place(ONE))
  items[0] = {...items[0], content: {...items[0].content, caption: 'our walk', edited: true}} as TimelineItemView
  api.of(message())
  expect(placeDelivery).toHaveBeenLastCalledWith(ONE, place(ONE, {caption: 'our walk'}))
})

it('doesn’t name a file that was hidden', () => {
  const {api, tell} = start([film(ONE, {content: {kind: 'video', filename: 'they-marry.mp4', spoiler: '', source: ONE}})])
  tell(ONE, 'lost')
  expect(api.lost('a')[0].place?.name).toBe('Hidden video')
})

it('knows after a restart which message a lost one is for, although it isn’t loaded', () => {
  const {api, tell} = start([])
  tell(ONE, 'lost', 0, 413, place(ONE, {roomId: 'b'}))
  expect(api.lost('b')).toEqual([{address: ONE, status: 413, place: place(ONE, {roomId: 'b'})}])
  expect(api.lost()).toHaveLength(1)
})

const original = {msgtype: 'm.video', body: 'film.mp4', file: {url: ONE, iv: 'i'}, 'm.mentions': {user_ids: ['@b:x']}, 'm.relates_to': {rel_type: 'm.thread', event_id: '$t'}}
const again = {...original, file: {url: 'mxc://x/again', iv: 'i'}, 'm.mentions': {}}
it('sends such a message anew, with the same key and place, and takes the first one away', async () => {
  const {api, tell, sendRawEvent, dropDelivery, redact} = start([film(ONE)], original)
  tell(ONE, 'lost')
  await api.sendAgain(api.lost('a')[0])
  expect(sendRawEvent).toHaveBeenCalledWith({room_id: 'a', event_type: 'm.room.message', content: again})
  expect(dropDelivery).toHaveBeenCalledWith(ONE)
  expect(redact).toHaveBeenCalledWith({room_id: 'a', event_id: `$${ONE}`})
  expect(api.lost()).toEqual([])
})

it.each([
  ['our *walk*', {body: 'our *walk*', format: 'org.matrix.custom.html', formatted_body: 'our <em>walk</em>'}], ['our walk', {body: 'our walk'}], ['', {body: 'film.mp4'}],
])('sends it with the caption that it was changed to last (%s)', async (caption, words) => {
  const {api, tell, sendRawEvent} = start([], {...original, body: 'or walk', filename: 'film.mp4', format: 'org.matrix.custom.html', formatted_body: '<b>or walk</b>'})
  tell(ONE, 'lost', 0, 403, place(ONE, {caption}))
  await api.sendAgain(api.lost()[0])
  expect(sendRawEvent).toHaveBeenCalledWith({room_id: 'a', event_type: 'm.room.message', content: {...again, filename: 'film.mp4', ...words}})
})

it.each(['sendAgain', 'sendRawEvent'] as const)('still names it if it can’t be sent anew (%s fails)', async which => {
  const all = start([film(ONE)], original)
  const {api, tell, dropDelivery, redact} = all
  tell(ONE, 'lost')
  all[which].mockRejectedValue(new Error('No'))
  await expect(api.sendAgain(api.lost('a')[0])).rejects.toThrow('No')
  expect([dropDelivery.mock.calls, redact.mock.calls, api.lost('a').length]).toEqual([[], [], 1])
})

it('sends nothing anew that isn’t lost, or whose message has another file by now', async () => {
  const {api, tell, sendAgain} = start([film(ONE)], {file: {url: TWO}})
  await expect(api.sendAgain({address: ONE, status: 403, place: place(ONE)})).rejects.toThrow('isn’t lost')
  tell(ONE, 'lost')
  await expect(api.sendAgain(api.lost('a')[0])).rejects.toThrow('gone')
  expect(sendAgain).not.toHaveBeenCalled()
})

it('gives one up together with its message, if that’s known', async () => {
  const {api, tell, dropDelivery, redact} = start([film(ONE)])
  tell(ONE, 'lost')
  tell(TWO, 'lost')
  for (const upload of api.lost('a')) await api.giveUp(upload)
  expect(redact).toHaveBeenCalledExactlyOnceWith({room_id: 'a', event_id: `$${ONE}`})
  await api.giveUp(api.lost()[0])
  expect(redact).toHaveBeenCalledTimes(1)
  expect(dropDelivery.mock.calls).toEqual([[ONE], [TWO]])
  expect(api.lost()).toEqual([])
})

it('stops for one that was given up before its message was out, if it’s clear which', () => {
  const {cancelled, tell, dropDelivery, api, message} = start([film(ONE)])
  tell(ONE, 'going')
  api.of(message())
  cancelled(4e6)
  expect(dropDelivery, 'its message is out').not.toHaveBeenCalled()
  tell(TWO, 'going')
  cancelled(7)
  expect(dropDelivery).not.toHaveBeenCalled()
  cancelled(4e6)
  expect(dropDelivery).toHaveBeenCalledExactlyOnceWith(TWO)
  tell(TWO, 'going')
  tell('mxc://x/three', 'going')
  cancelled(4e6)
  expect(dropDelivery).toHaveBeenCalledTimes(1)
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
