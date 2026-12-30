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
const start = (items: TimelineItemView[], original: object = {}, state = 'joined', create = createDeliveries) => {
  const [sendRawEvent, redact] = [vi.fn(async () => '$new'), vi.fn(async () => null)]
  const {engine, tellOfUpload, emit} = fakeEngine({messages: {sendRawEvent, redact}, timeline: {eventSource: async () => ({source: JSON.stringify({content: original})})}})
  const calls = {dropDelivery: vi.fn(async () => {}), placeDelivery: vi.fn(async () => {}), sendAgain: vi.fn(async () => 'mxc://x/again')}
  Object.assign(engine, calls)
  const read = (roomId: string, one: TimelineItemView) => toMessage(one, roomId, '@me:x')
  const changed = vi.fn(async () => {})
  const {api, deleted} = create({
    engine, onDispose: () => {}, changed, listed: Promise.resolve(), rooms: () => ['a', 'b'].map(id => ({room_id: id, state})),
    item: ({eventId}: Message) => items.find(({event_id: id}) => id === eventId) ?? null,
  } as unknown as ChatCore, {itemsIn: roomId => (roomId === 'a' ? items : []), read})
  const tell = (address: string, state: 'going' | 'lost' | 'sent' | 'failed', sent = 0, status: number | null = 403, place?: DeliveryPlace, over: object = {}) =>
    tellOfUpload({address, size: 4e6, sent, state, ...place && {place}, ...over, ...state !== 'going' && {status, sendMs: 1, answerMs: 9999}} as DeliveryNews)
  const redacted = (eventId: string, roomId = 'a') => emit({type: 'widget_room_event', event: {type: 'm.room.redaction', room_id: roomId, redacts: eventId, content: {redacts: eventId}}} as never)
  return {api, deleted, tell, redacted, redact, changed, sendRawEvent, ...calls, message: (at = 0) => read('a', items[at]) as Message}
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
  expect([api.lost('a'), api.lost()], 'its message isn’t out yet').toEqual([[], [{address: ONE, status: 403, place: null, isBusy: false}]])
  tell(TWO, 'going')
  tell(TWO, 'lost')
  expect(api.lost('a')).toEqual([{address: TWO, status: 403, place: place(TWO), isBusy: false}])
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
  expect(api.lost('b')).toEqual([{address: ONE, status: 413, place: place(ONE, {roomId: 'b'}), isBusy: false}])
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
  await expect(api.sendAgain({address: ONE, status: 403, place: place(ONE), isBusy: false})).rejects.toThrow('isn’t lost')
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

it('says that it goes on by itself only of one that the browser can still take, and only if it’s the only one', async () => {
  vi.resetModules()
  vi.stubGlobal('BackgroundFetchManager', class {})
  vi.doMock('@/engine/backgroundParts', () => ({}))
  const {createDeliveries: create} = await import('./deliveries')
  vi.unstubAllGlobals()
  const {api, tell, message} = start([film(ONE), film(TWO)], {}, 'joined', create)
  const goOn = () => [0, 1].map(at => api.of(message(at))?.goesOn)
  tell(ONE, 'going')
  expect(goOn()).toEqual([true, undefined])
  tell(TWO, 'going')
  expect(goOn()).toEqual([false, false])
  tell(TWO, 'sent')
  expect(goOn()[0]).toBe(true)
  tell(ONE, 'going', 0, null, undefined, {onlyHere: true})
  expect(goOn()[0]).toBe(false)
})

it('names one also above the list of rooms before anybody has looked at its message, if that’s loaded', () => {
  const {api, tell} = start([film(ONE)])
  tell(ONE, 'lost')
  expect(api.lost()[0].place).toEqual(place(ONE))
})

it('keeps nothing that an extension only says of a message', () => {
  const {api, tell, message, placeDelivery} = start([film(ONE)])
  tell(ONE, 'going')
  const real = message() as Message & {content: object}
  api.of({...real, caption: 'words nobody wrote', content: {...real.content, edited: true}} as Message)
  expect(placeDelivery).toHaveBeenCalledExactlyOnceWith(ONE, place(ONE))
  api.of({...real, eventId: '$other'} as Message)
  expect(placeDelivery).toHaveBeenCalledOnce()
})

const held = <T,>(value: T) => {
  let go = () => {}
  const later = new Promise<T>(resolve => { go = () => resolve(value) })
  return {later, go}
}
it('sends one again only once, however often somebody asks, and deletes none meanwhile', async () => {
  const {api, tell, sendRawEvent, sendAgain, redact} = start([film(ONE)], original)
  tell(ONE, 'lost')
  const {later, go} = held('mxc://x/again')
  sendAgain.mockReturnValue(later)
  const [lost] = api.lost('a')
  const first = api.sendAgain(lost)
  expect(api.lost('a')[0].isBusy).toBe(true)
  await expect(api.sendAgain(lost)).rejects.toThrow('just being')
  await expect(api.giveUp(lost)).rejects.toThrow('just being')
  expect(redact).not.toHaveBeenCalled()
  go()
  await first
  expect([sendRawEvent.mock.calls.length, redact.mock.calls.length]).toEqual([1, 1])
})

it('doesn’t send again what was deleted meanwhile, such as on another device', async () => {
  const content = {...original} as {file?: object}
  const {api, tell, sendRawEvent, sendAgain, redacted, dropDelivery} = start([film(ONE)], content)
  tell(ONE, 'lost')
  const {later, go} = held('mxc://x/again')
  sendAgain.mockReturnValue(later)
  const sending = api.sendAgain(api.lost('a')[0])
  await vi.waitFor(() => expect(sendAgain).toHaveBeenCalled())
  redacted(`$${ONE}`)
  await new Promise(resolve => setImmediate(resolve))
  expect(dropDelivery, 'somebody only says so').not.toHaveBeenCalled()
  delete content.file
  redacted(`$${ONE}`)
  await vi.waitFor(() => expect(dropDelivery).toHaveBeenCalled())
  go()
  await expect(sending).rejects.toThrow('gone')
  expect([sendRawEvent.mock.calls.length, dropDelivery.mock.calls]).toEqual([0, [[ONE]]])
})

it('looks at the message once more before it sends it again, also if nobody has said that it was deleted', async () => {
  const content = {...original} as {file?: object}
  const {api, tell, sendRawEvent, sendAgain} = start([film(ONE)], content)
  tell(ONE, 'lost')
  sendAgain.mockImplementation(async () => {
    delete content.file
    return 'mxc://x/again'
  })
  await expect(api.sendAgain(api.lost('a')[0])).rejects.toThrow('gone')
  expect(sendRawEvent).not.toHaveBeenCalled()
})

it('doesn’t send again what was deleted here meanwhile, although the server hasn’t heard of that yet', async () => {
  const {api, tell, sendRawEvent, sendAgain, deleted, message} = start([film(ONE)], original)
  tell(ONE, 'lost')
  sendAgain.mockImplementation(async () => {
    deleted(message())
    return 'mxc://x/again'
  })
  await expect(api.sendAgain(api.lost('a')[0])).rejects.toThrow('gone')
  expect(sendRawEvent).not.toHaveBeenCalled()
})

it('stops for a message that was deleted elsewhere, and only for that', async () => {
  const {api, tell, message, redacted, dropDelivery} = start([film(ONE), film(TWO)])
  for (const [at, address] of [ONE, TWO].entries()) {
    tell(address, 'going')
    api.of(message(at))
  }
  redacted(`$${ONE}`, 'b')
  redacted('$other')
  tell(TWO, 'sent')
  redacted(`$${TWO}`)
  await new Promise(resolve => setImmediate(resolve))
  expect(dropDelivery).not.toHaveBeenCalled()
  redacted(`$${ONE}`)
  await vi.waitFor(() => expect(dropDelivery).toHaveBeenCalledExactlyOnceWith(ONE))
  expect(api.of(message())).toBeNull()
})

it('can be put away also by whoever has left the room', async () => {
  const {api, tell, redact, dropDelivery} = start([film(ONE)], {}, 'left')
  tell(ONE, 'lost')
  await api.giveUp(api.lost()[0])
  expect([redact.mock.calls, dropDelivery.mock.calls]).toEqual([[], [[ONE]]])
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
