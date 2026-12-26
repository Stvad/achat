import {expect, it, vi} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, Message} from './api'
import {fakeEngine, item} from './engine.testing'
import {createEngineChat} from './engineChat'

const [ROOM, ROOT] = ['!r:x', '$root']
const inThread = {thread_root: ROOT}

/** A room and one thread in it, whose lists the engine numbers alike. */
const setUp = async ({receipts = {}, room = [], thread = [], eventSource = async () => ({source: JSON.stringify({sender: '@b:x', content: {body: 'long ago'}}), encrypted: true, encryption: null})}: {eventSource?: () => Promise<object>; receipts?: {main?: string; thread?: string}; room?: TimelineItemView[]; thread?: TimelineItemView[]} = {}) => {
  const send = vi.fn(async () => null)
  const markRead = vi.fn(async () => null)
  const edit = vi.fn(async () => null)
  const sendLocation = vi.fn(async () => null)
  const subscribe = vi.fn(async ({focus}: {focus?: {kind: string; root_event_id: string}}) => (focus ? {subscription: 2, items: thread} : {subscription: 1, items: room}))
  const {engine, emit} = fakeEngine({
    account: {setReadReceipts: async () => null},
    messages: {send, edit, sendLocation},
    members: {list: async () => []},
    timeline: {
      subscribeRoomList: async () => ({subscription: 0, rooms: []}), subscribe, markRead, unsubscribe: async () => null,
      paginate: async () => ({reached_end: true, added: false}),
      unreadDiagnostics: async () => ({main: {receipt_event_id: receipts.main ?? null}, threads: receipts.thread ? [{root_event_id: ROOT, receipt_event_id: receipts.thread}] : []}),
      eventSource,
    },
  })
  const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
  const only = chat.threads.in(ROOM, ROOT)
  only.messages(ROOM)
  chat.messages(ROOM)
  await vi.waitFor(() => expect([chat.messages(ROOM).length, only.messages(ROOM).length]).toEqual([room.length, thread.length]))
  return {chat, only, send, sendLocation, edit, markRead, subscribe, emit}
}

const root = item('0', {event_id: ROOT, timestamp: 1, thread_root: ROOT})
const [one, two] = [item('1', {event_id: '$one', timestamp: 2, ...inThread}), item('2', {event_id: '$two', timestamp: 4, ...inThread})]
const aside = item('9', {event_id: '$aside', timestamp: 3})
const both = {room: [root, one, aside, two], thread: [root, one, two]}

it('shows a thread by itself, and the same messages in the room', async () => {
  const {chat, only, subscribe} = await setUp(both)
  expect(subscribe).toHaveBeenCalledWith({room_id: ROOM, hidden_events: false, focus: {kind: 'thread', root_event_id: ROOT}})
  expect(only.messages(ROOM).map(({eventId, threadId}) => [eventId, threadId])).toEqual([[ROOT, ROOT], ['$one', ROOT], ['$two', ROOT]])
  expect(chat.messages(ROOM).map(({eventId, threadId, threadReplies}) => [eventId, threadId, threadReplies])).toEqual([[ROOT, null, 2], ['$one', ROOT, 0], ['$aside', null, 0], ['$two', ROOT, 0]])
  expect([chat.threads.here, only.threads.here]).toEqual([null, ROOT])
  expect(chat.threads.in(ROOM, ROOT)).toBe(only)
})

it('says what the thread is about in the room, where that isn’t obvious', async () => {
  const {chat, only} = await setUp(both)
  expect(chat.messages(ROOM).map(({replyTo}) => replyTo?.id ?? null)).toEqual([null, ROOT, null, ROOT])
  expect(only.messages(ROOM).map(({replyTo}) => replyTo)).toEqual([null, null, null])
})

it('tells apart messages that have the same number in the room and in the thread', async () => {
  const {chat, only, edit} = await setUp({room: [item('1', {event_id: '$other', content: {kind: 'image', filename: 'other', caption: 'has one'}})], thread: [item('1', {event_id: '$one', ...inThread, content: {kind: 'image', filename: 'one', caption: null}})]})
  const [[other], [message]] = [chat.messages(ROOM), only.messages(ROOM)]
  expect(message.id).not.toBe(other.id)
  expect(await only.changes.addCaption(message, {body: 'x'})).toBe(true)
  expect(edit).toHaveBeenCalledWith(expect.objectContaining({event_id: '$one'}))
  expect(await chat.changes.addCaption(other, {body: 'x'})).toBe(false)
})

it('sends into the thread from there, and into the room from the room', async () => {
  const {chat, only, send} = await setUp(both)
  await only.sendText(ROOM, {body: 'a'})
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({body: 'a', thread_root: ROOT}))
  await chat.sendText(ROOM, {body: 'b'})
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({body: 'b', thread_root: null}))
  await only.sendText('!elsewhere:x', {body: 'c'})
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({body: 'c', thread_root: null}))
})

it('sends a place into the thread too', async () => {
  const {chat, only, sendLocation} = await setUp(both)
  const place = {latitude: 1, longitude: 2, accuracy: null}
  await only.places.send(ROOM, {place})
  expect(sendLocation).toHaveBeenLastCalledWith(expect.objectContaining({geo_uri: 'geo:1.00000,2.00000', thread_root: ROOT}))
  await chat.places.send(ROOM, {place})
  expect(sendLocation).toHaveBeenLastCalledWith(expect.objectContaining({thread_root: null}))
  await only.places.send(ROOM, {place, replyTo: only.messages(ROOM)[1]})
  expect(sendLocation).toHaveBeenLastCalledWith(expect.objectContaining({in_reply_to: '$one', thread_root: ROOT}))
})

it('answers a message where it is', async () => {
  const {chat, only, send} = await setUp(both)
  const answer = async (replyTo: Message, from: ChatApi = chat) => {
    await from.sendText(ROOM, {body: 'x', replyTo})
    return send.mock.lastCall as unknown
  }
  expect(await answer(chat.messages(ROOM)[1])).toMatchObject([{in_reply_to: '$one', thread_root: ROOT}])
  expect(await answer(chat.messages(ROOM)[0]), 'in the room the first message isn’t in its thread').toMatchObject([{in_reply_to: ROOT, thread_root: null}])
  expect(await answer(only.messages(ROOM)[0], only)).toMatchObject([{in_reply_to: ROOT, thread_root: ROOT}])
})

it('marks only the thread as read', async () => {
  const {only, markRead} = await setUp(both)
  await only.reading.markRead(ROOM)
  expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$two', thread_root: ROOT}]])
})

it('begins at what’s unread in the thread, whatever was read in the room on another device', async () => {
  const {only} = await setUp({...both, receipts: {main: '$aside', thread: '$one'}})
  expect(await only.reading.firstUnread(ROOM)).toBe('$two')
})

it('goes by the room for a thread that was never read by itself, so nothing new passes for read', async () => {
  const first = async (given: Parameters<typeof setUp>[0]) => (await setUp(given)).only.reading.firstUnread(ROOM)
  expect(await first({...both, receipts: {main: '$aside'}})).toBe('$two')
  expect(await first({...both, receipts: {main: ROOT}})).toBe('$one')
  expect(await first({...both, receipts: {main: '$two'}})).toBeNull()
  expect(await first(both), 'nothing was ever read, so there’s no place to begin at').toBeNull()
  const begunLater = {room: [aside, item('0', {...root, timestamp: 5}), item('1', {...one, timestamp: 6})], thread: [item('0', {...root, timestamp: 5}), item('1', {...one, timestamp: 6})]}
  const began = performance.now()
  expect(await first({...begunLater, receipts: {main: '$aside'}})).toBe(ROOT)
  expect(performance.now() - began, 'it must not wait for more, because a slow start shows the end instead').toBeLessThan(900)
})

it('waits to hear when something was sent that nothing here shows', async () => {
  let answer: (source: object) => void = () => {}
  const {only} = await setUp({...both, receipts: {main: '$far'}, eventSource: () => new Promise(resolve => { answer = resolve })})
  const settled = vi.fn()
  const first = only.reading.firstUnread(ROOM)
  first.finally(settled).catch(() => {})
  // Longer than it waits for messages that are still on their way.
  await new Promise(resolve => setTimeout(resolve, 1300))
  expect(settled).not.toHaveBeenCalled()
  answer({source: '{"origin_server_ts": 3}'})
  expect(await first).toBe('$two')
})

it('isn’t misled by a message in the room that claims to be from the future', async () => {
  const {chat, only} = await setUp({...both, room: [root, one, item('9', {event_id: '$aside', timestamp: 9e15}), two]})
  await chat.reading.markRead(ROOM, chat.messages(ROOM)[2])
  expect(await only.reading.firstUnread(ROOM)).toBe('$two')
})

it('doesn’t tell the server that a message was read in a thread nobody has begun', async () => {
  const {only, markRead} = await setUp({room: [aside], thread: [root]})
  await only.reading.markRead(ROOM)
  expect(markRead).not.toHaveBeenCalled()
})

it('counts what was read in the room here, because the room shows it too', async () => {
  const {chat, only} = await setUp({...both, receipts: {thread: '$one'}})
  await chat.reading.markRead(ROOM, chat.messages(ROOM)[2])
  expect(await only.reading.firstUnread(ROOM), 'read up to before it').toBe('$two')
  await chat.reading.markRead(ROOM)
  expect(await only.reading.firstUnread(ROOM)).toBeNull()
})

it('finds a message in the thread by the id it has there', async () => {
  const {only} = await setUp(both)
  expect(await only.history.loadBackTo(ROOM, '$one')).toBe(only.messages(ROOM)[1].id)
  await expect(only.history.loadBackTo(ROOM, '$aside')).rejects.toThrow('isn’t there')
})

it('keeps a thread up to date apart from its room', async () => {
  const {chat, only, emit} = await setUp(both)
  const before = chat.messages(ROOM)
  emit({type: 'timeline_diff', subscription: 2, diffs: [{op: 'push_back', value: item('3', {event_id: '$three', ...inThread})}]})
  await vi.waitFor(() => expect(only.messages(ROOM)).toHaveLength(4))
  expect(chat.messages(ROOM)).toBe(before)
})

it('goes by the later of what was read here in the thread and in the room', async () => {
  const {chat, only} = await setUp(both)
  await only.reading.markRead(ROOM, only.messages(ROOM)[1])
  await chat.reading.markRead(ROOM, chat.messages(ROOM)[0])
  expect(await only.reading.firstUnread(ROOM)).toBe('$two')
  await chat.reading.markRead(ROOM)
  expect(await only.reading.firstUnread(ROOM)).toBeNull()
})

it('quotes in the thread what only the room has loaded', async () => {
  const {only} = await setUp({room: [item('9', {event_id: '$old'})], thread: [item('1', {event_id: '$one', ...inThread, in_reply_to: {event_id: '$old'}})]})
  expect(only.messages(ROOM)[0].replyTo).toMatchObject({state: 'known', text: '9'})
})

it('shows in the thread what was looked up for a quote there', async () => {
  const {only} = await setUp({thread: [item('1', {event_id: '$one', ...inThread, in_reply_to: {event_id: '$far'}})]})
  const quote = () => only.messages(ROOM)[0].replyTo
  expect(quote()).toMatchObject({id: '$far', state: 'unknown'})
  await only.replies.load(only.messages(ROOM)[0])
  expect(quote()).toMatchObject({state: 'known', text: 'long ago'})
})

it('shows what someone sends at once, though the room has just told of it', async () => {
  const {chat, only, emit} = await setUp(both)
  await new Promise(resolve => setTimeout(resolve, 250)) // so that nothing before this is still being told
  const seen: (string | undefined)[] = []
  chat.subscribe(() => seen.push(only.messages(ROOM).at(-1)?.status))
  const echo = item('4', {event_id: null, is_own: true, ...inThread, send_state: {status: 'sending', progress: null}})
  emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'push_back', value: echo}]})
  await vi.waitFor(() => expect(seen).toHaveLength(1))
  emit({type: 'timeline_diff', subscription: 2, diffs: [{op: 'push_back', value: echo}]})
  await new Promise(resolve => setTimeout(resolve, 20))
  expect(seen).toEqual(['sent', 'sending'])
})
