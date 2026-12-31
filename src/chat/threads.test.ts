import {afterEach, beforeEach, describe, expect, it, onTestFinished, vi} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, ThreadSummary} from './api'
import {EngineError} from '@/engine/engine'
import {fakeEngine, item, refusal} from './engine.testing'
import {createEngineChat} from './engineChat'

const [ROOM, ROOT] = ['!r:x', '$root']
const inThread = {thread_root: ROOT}

/** When this device began to show threads by themselves. */
const SINCE = 2
beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('achat.threads', JSON.stringify({deviceId: 'D', at: SINCE}))
})

interface Given {
  room?: TimelineItemView[]
  /** The answer to a request for older messages. */
  page?: () => Promise<{reached_end: boolean; added: boolean}>
  thread?: TimelineItemView[]
  /** What the server says was read last. */
  receipts?: {main?: string; thread?: string; threadAt?: number}
  /** What the engine counts in the thread, once it was read there. */
  counted?: {unread: number; notifying: number; highlight: number}
  /** What it would notify about. */
  inbox?: object[]
  source?: object | Promise<object>
  roots?: TimelineItemView[]
  /** Leads to the server's next threads. */
  more?: string | null
  /** What the engine can't do yet. */
  counting?: () => void
  /** Gets the replies that a sync left out. */
  refresh?: () => Promise<object>
  looking?: () => void | Promise<void>
  /** The room as the engine lists it, where it matters. */
  listed?: object
  /** What the engine has stored, from the newest on. */
  events?: () => object[]
}

const summary = {
  room_id: ROOM, display_name: 'R', display_avatar_url: null, state: 'joined', room_kind: 'room', is_direct: false, direct_targets: [], tags: [], encrypted: true, unread: 0,
  counts: {unread: 1, notifying: 1, highlight: 0, marked: false}, notification: {room: null, default: 'all'}, latest_event: null,
}
const notified = (id: string, ts: number, over: object = {}) => ({room_id: ROOM, event_id: id, thread_root: ROOT, sender: '@b:x', ts, highlight: false, read: false, ...over})

/** A room and one thread in it, whose lists the engine numbers alike. */
const setUp = async ({page = async () => ({reached_end: true, added: false}), receipts = {}, room = [], thread = [], counted = {unread: 0, notifying: 0, highlight: 0}, inbox = [], roots = [], more = 'more', counting = () => {}, looking = () => {}, refresh = async () => ({added_reply: null, complete: true}), source = {sender: '@b:x', content: {body: 'long ago'}}, listed = {}, events = () => []}: Given = {}, look = true) => {
  const send = vi.fn(async () => null)
  const markRead = vi.fn(async () => null)
  const edit = vi.fn(async () => null)
  const sendLocation = vi.fn(async () => null)
  const outgoing = {retrySend: vi.fn(async () => null), cancelSend: vi.fn(async () => true)}
  const subscribe = vi.fn(async ({focus}: {focus?: {kind: string; root_event_id: string}}) => (focus ? {subscription: 2, items: thread} : {subscription: 1, items: room}))
  const notifications = {inbox: vi.fn(async () => {
    const items = [...inbox]
    await looking()
    return {items, has_more: false}
  })}
  const listThreads = vi.fn(async ({from}: {from: string | null}) => ({roots, next_batch: from === null ? more : null}))
  const eventSource = vi.fn(async () => ({source: JSON.stringify(await source), encrypted: true, encryption: null}))
  const refreshThread = vi.fn(refresh)
  const {engine, emit} = fakeEngine({
    account: {setReadReceipts: async () => null}, notifications,
    messages: {send, edit, sendLocation, ...outgoing},
    members: {list: async () => []},
    timeline: {
      subscribeRoomList: async () => ({subscription: 0}), subscribe, markRead, unsubscribe: async () => null, listThreads,
      paginate: page, events: async ({limit}: {limit: number}) => events().slice(0, limit),
      eventItems: async ({event_ids: ids}: {event_ids: string[]}) => [...room, ...thread].filter(({event_id}) => ids.includes(event_id!)),
      refreshThread,
      unreadDiagnostics: async () => {
        counting()
        return {main: {receipt_event_id: receipts.main ?? null}, threads: [{root_event_id: ROOT, receipt_event_id: receipts.thread ?? null, receipt_timestamp: receipts.threadAt, ...counted}]}
      },
      eventSource,
    },
  })
  const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
  onTestFinished(chat.dispose) // or it goes on looking for news after the last test
  emit({type: 'room_list_diff', subscription: 0, diffs: [{op: 'reset', values: [{...summary, ...listed}]}]})
  const only = chat.threads.in(ROOM, ROOT)
  if (look) {
    only.messages(ROOM)
    chat.messages(ROOM)
    // It can also begin with a message from the room.
    await vi.waitFor(() => expect([only.messages(ROOM).length >= thread.length, chat.messages(ROOM).length > 0]).toEqual([true, room.length > 0]))
  }
  const answerAboutRooms = (answered: boolean) => vi.mocked(engine.onRoomsAnswered).mock.calls.forEach(([hear]) => hear(answered))
  return {chat, only, answerAboutRooms, refreshThread, outgoing, send, sendLocation, edit, markRead, subscribe, listThreads, eventSource, emit}
}

const root = item('0', {event_id: ROOT, timestamp: 1})
const [one, two] = [item('1', {event_id: '$one', timestamp: 2, ...inThread}), item('2', {event_id: '$two', timestamp: 4, ...inThread})]
const aside = item('9', {event_id: '$aside', timestamp: 3})
const both = {room: [root, one, aside, two], thread: [root, one, two]}
const [mine, waiting, refused] = [{is_own: true, sender: '@me:x'}, {status: 'failed', recoverable: true}, {status: 'failed', recoverable: false}]

const inRoom = (chat: ChatApi) => chat.messages(ROOM).map(({eventId, thread}) => [eventId, thread])
const thread = (over: Partial<ThreadSummary> = {}): ThreadSummary => ({replies: 2, lastAt: 4, unread: 1, mayBeFewer: false, failed: false, people: [expect.objectContaining({id: '@b:x'})], last: expect.objectContaining({words: '2'}), ...over})

it('shows a thread by itself, and in the room only the message it’s about', async () => {
  const {chat, only, subscribe} = await setUp(both)
  expect(subscribe).toHaveBeenCalledWith({room_id: ROOM, hidden_events: false, focus: {kind: 'thread', root_event_id: ROOT}})
  expect(only.messages(ROOM).map(({eventId, threadId}) => [eventId, threadId])).toEqual([[ROOT, ROOT], ['$one', ROOT], ['$two', ROOT]])
  await vi.waitFor(() => expect(inRoom(chat)).toEqual([[ROOT, thread()], ['$aside', null]]))
  expect(chat.messages(ROOM).every(({threadId}) => threadId === null)).toBe(true)
  expect([chat.threads.here, only.threads.here]).toEqual([null, ROOT])
  expect(chat.threads.in(ROOM, ROOT)).toBe(only)
})

it('goes on showing where a thread is after the message it’s about was deleted', async () => {
  const gone = {content: {kind: 'redacted'}}
  const deleted = item('0', {...root, ...gone})
  const {chat, only} = await setUp({room: [deleted, one, item('8', {event_id: '$other', ...gone})], thread: [deleted, one]})
  expect(chat.messages(ROOM).map(({eventId, kind}) => [eventId, kind])).toEqual([[ROOT, 'deleted']])
  const [start] = only.messages(ROOM)
  expect(start.kind).toBe('deleted')
  expect([only.replies.canReply(start), only.reactions.canReact(start), only.changes.canDelete(start)]).toEqual([false, false, false])
})

it('shows that the message a thread is about was deleted when the engine told only the room', async () => {
  const quoting = item('1', {event_id: '$one', timestamp: 2, ...inThread, in_reply_to: {event_id: ROOT}})
  const {chat, only, emit} = await setUp({room: [root, quoting], thread: [root, quoting]})
  expect(only.messages(ROOM)[0]).toMatchObject({kind: 'm.text', body: '0'})
  const [{id}] = only.messages(ROOM)
  emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'set', index: 0, value: item('0', {...root, content: {kind: 'redacted'}})}]})
  expect(chat.messages(ROOM)[0].kind).toBe('deleted')
  const [start, reply] = only.messages(ROOM)
  expect(start).toMatchObject({id, eventId: ROOT, kind: 'deleted', body: ''})
  expect(start.content).toMatchObject({kind: 'redacted'})
  expect(reply.replyTo).toMatchObject({state: 'gone', text: ''})
})

it('says in the room that something written in a thread didn’t send', async () => {
  const echo = (id: string, send_state: object) => item(id, {event_id: null, ...inThread, ...mine, send_state})
  const {chat} = await setUp({room: [root, echo('1', waiting), echo('2', refused)], thread: [root]})
  expect(inRoom(chat)).toEqual([[ROOT, expect.objectContaining({replies: 1, failed: true})]])
  expect(chat.threads.failed(ROOM)).toBe(true)
  expect((await setUp({room: [root, echo('1', waiting)], thread: [root]})).chat.threads.failed(ROOM)).toBe(false)
})

it('says what didn’t send in a room and its threads, the oldest first, but not what goes on trying', async () => {
  const echo = (id: string, send_state: object, over: object = {}) => item(id, {event_id: null, transaction_id: id, ...mine, send_state, ...over})
  const {chat} = await setUp({room: [root, echo('1', waiting), echo('2', refused, inThread), echo('3', refused), item('4')], thread: [root]})
  expect(chat.outbox.failed(ROOM).map(({body, threadId, status}) => [body, threadId, status])).toEqual([['2', ROOT, 'failed'], ['3', null, 'failed']])
  expect(chat.outbox.failed('!never-opened:x')).toEqual([])
})

it('tries again or gives up exactly the message it names, although a room and its thread number theirs alike', async () => {
  const echo = (id: string, transaction_id: string, send_state: object) => item(id, {event_id: null, transaction_id, ...inThread, ...mine, send_state})
  const {chat, only, outgoing} = await setUp({room: [root, echo('7', 'refused', refused), echo('8', 'behind it', waiting)], thread: [root, echo('8', 'refused', refused), echo('7', 'behind it', waiting)]})
  only.messages(ROOM)
  for (const from of [chat, only]) {
    const [failed] = from.outbox.failed(ROOM)
    await from.outbox.drop(failed)
    await from.outbox.retry(failed)
  }
  const refusedOne = {room_id: ROOM, transaction_id: 'refused'}
  expect(outgoing.cancelSend.mock.calls).toEqual([[refusedOne], [refusedOne]])
  expect(outgoing.retrySend.mock.calls).toEqual([[refusedOne], [refusedOne]])
})

it('acts on the message somebody saw, also when its row has become another one’s meanwhile', async () => {
  const echo = (id: string, transaction_id: string, send_state: object = refused) => item(id, {event_id: null, transaction_id, ...mine, send_state})
  const {chat, outgoing, emit} = await setUp({room: [root, echo('7', 'seen')], thread: [root]})
  const [seen] = chat.outbox.failed(ROOM)
  // As when the room was closed and opened again: the engine counts from the start.
  emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'reset', values: [root, echo('7', 'another'), echo('8', 'seen')]}]})
  await vi.waitFor(() => expect(chat.outbox.failed(ROOM).length).toBe(2))
  await chat.outbox.drop(seen)
  await chat.outbox.retry(seen)
  const it = {room_id: ROOM, transaction_id: 'seen'}
  expect([outgoing.cancelSend.mock.calls, outgoing.retrySend.mock.calls]).toEqual([[[it]], [[it]]])
  // By now it's sent, or was given up elsewhere.
  outgoing.retrySend.mockRejectedValue(new EngineError('messages.retry_send', JSON.stringify({code: 'unknown_local_echo'})) as never)
  await expect(chat.outbox.retry(seen)).rejects.toThrow('This message isn’t waiting to be sent any more.')
  outgoing.cancelSend.mockResolvedValue(false)
  await expect(chat.outbox.drop(seen)).rejects.toThrow('Too late, it has just been sent.')
})

it('still knows what it called a message before that was sent, in the room and in its thread', async () => {
  const echo = item('7', {event_id: null, transaction_id: 't1', ...inThread, ...mine, send_state: {status: 'sending', progress: null}})
  const {chat, only, emit} = await setUp({room: [root, echo, item('8', {event_id: null, transaction_id: 't2', ...mine, send_state: waiting})], thread: [root, echo]})
  // The server's copy takes the row of the engine's own, which it may put elsewhere in the list.
  const sent = item('7', {event_id: '$sent', transaction_id: null, ...inThread, ...mine})
  emit({type: 'timeline_diff', subscription: 2, diffs: [{op: 'remove', index: 1}, {op: 'push_back', value: sent}]})
  emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'set', index: 2, value: item('8', {event_id: '$other', transaction_id: 't2', ...mine})}, {op: 'set', index: 2, value: item('8', {event_id: '$other', transaction_id: null, ...mine})}]})
  await vi.waitFor(() => expect(only.messages(ROOM).at(-1)?.eventId).toBe('$sent'))
  expect(only.messages(ROOM).at(-1)).toMatchObject({eventId: '$sent', transactionId: 't1', status: 'sent'})
  await vi.waitFor(() => expect(chat.messages(ROOM).at(-1)).toMatchObject({eventId: '$other', transactionId: 't2', status: 'sent'}))
  // Another message in a row of the same number, in a list that began anew.
  emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'reset', values: [root, item('7', {event_id: '$theirs'})]}]})
  await vi.waitFor(() => expect(chat.messages(ROOM).at(-1)?.eventId).toBe('$theirs'))
  expect(chat.messages(ROOM).at(-1)?.transactionId).toBeNull()
})

it('knows whether something that failed holds up what was written after it, threads included', async () => {
  const echo = (id: string, send_state: object, over: object = {}) => item(id, {event_id: null, transaction_id: id, ...mine, send_state, ...over})
  const forbidden = {...refused, error: 'the server returned an error: [403 / M_FORBIDDEN] no'}
  const holds = async (...items: TimelineItemView[]) => (await setUp({room: [root, ...items], thread: [root]})).chat.outbox.isHeldUp(ROOM)
  expect(await holds(echo('1', refused), echo('2', waiting))).toBe(true)
  expect(await holds(echo('1', refused, inThread), echo('2', waiting))).toBe(true)
  expect(await holds(echo('1', refused), echo('2', waiting, inThread))).toBe(true)
  expect(await holds(echo('1', refused))).toBe(false)
  expect(await holds(echo('1', waiting), echo('2', waiting))).toBe(false)
  expect(await holds(echo('1', forbidden), echo('2', waiting)), 'the engine goes on after that one').toBe(false)
  expect(await holds(echo('1', forbidden), echo('2', refused), echo('3', waiting))).toBe(true)
})

it('says who wrote in a thread, the latest first, and what came last', async () => {
  const reply = (id: string, sender: string, over: object = {}) => item(id, {event_id: `$${id}`, ...inThread, sender, sender_name: sender.slice(1, 2), sender_avatar: `mxc://x/${id}`, ...over})
  const summaryOf = async (...replies: TimelineItemView[]) => (await setUp({room: [root, ...replies], thread: []})).chat.messages(ROOM)[0].thread!
  const said = await summaryOf(reply('1', '@b:x'), reply('2', '@c:x'), reply('3', '@b:x'), reply('4', '@me:x', {is_own: true, send_state: refused, event_id: null}))
  expect(said.people).toEqual([{id: '@b:x', name: 'b', picture: 'mxc://x/3'}, {id: '@c:x', name: 'c', picture: 'mxc://x/2'}])
  expect(said.last, 'what didn’t send isn’t the last of it').toMatchObject({senderName: 'b', mine: false, words: '3'})
  const locked = await summaryOf(reply('1', '@b:x'), reply('2', '@c:x', {content: {kind: 'unable_to_decrypt'}}))
  expect(locked.last).toMatchObject({senderName: 'c', words: 'A message that can’t be decrypted yet'})
  expect((await summaryOf(reply('1', '@b:x'), reply('2', '@c:x', {content: {kind: 'redacted'}}))).last).toMatchObject({words: '1'})
  const hides = await summaryOf(reply('1', '@b:x', {content: {kind: 'message', msgtype: 'text', body: 'it was the butler', html: 'it was <span data-mx-spoiler>the butler</span>', edited: false}}))
  expect(hides.last, 'not what’s behind a spoiler').toMatchObject({words: 'it was …'})
  const inClear = await summaryOf(reply('1', '@b:x', {shield: {code: 'sent_in_clear', critical: true}, content: {kind: 'audio', filename: 'x.ogg', voice: true, source: 's'}}))
  expect(inClear.last).toMatchObject({words: 'Voice message', trustIssue: {level: 'warning'}})
})

it('doesn’t take what somebody writes in a thread as a sign that they’ve read the room', async () => {
  const {chat} = await setUp({room: [item('1', {event_id: '$mine', ...mine}), item('2', {...inThread, read_by: ['@b:x', '@c:x']})], thread: []})
  expect(chat.messages(ROOM)[0].seenBy, 'while @c:x did read up to there').toEqual([{id: '@c:x', at: null}])
})

it('counts what others wrote in a thread since this device shows them apart, until the thread was read', async () => {
  const unread = async (given: Given) => {
    const {chat, only} = await setUp(given)
    await only.reading.firstUnread(ROOM) // by then it has counted
    return chat.threads.unread(ROOM, ROOT)
  }
  expect(await unread(both), 'the first reply is from before').toBe(1)
  expect(await unread({...both, receipts: {main: '$two'}}), 'reading the room shows nobody what’s in the thread').toBe(1)
  expect(await unread({...both, room: [root, one, item('2', {...two, ...mine})]})).toBe(0)
  expect(await unread({...both, receipts: {thread: '$two'}})).toBe(0)
  const counted = {unread: 2, notifying: 2, highlight: 1}
  expect(await unread({...both, receipts: {thread: '$earlier'}, counted}), 'once it was read, the engine counts right').toBe(2)
  expect(await unread({...both, counted}), 'before that, it doesn’t').toBe(1)
})

it('adds what’s new in threads to the room’s own count, also in a room that wasn’t opened', async () => {
  const {chat} = await setUp({inbox: [notified('$one', 2), notified('$two', 4), notified('$three', 5, {highlight: true}), notified('$mine', 6, {sender: '@me:x'}), notified('$aside', 7, {thread_root: null})]}, false)
  await vi.waitFor(() => expect(chat.rooms()[0]).toMatchObject({unread: 1 + 2, unreadInRoom: 1, mentions: 1, quietNews: true}))
  expect(chat.room(ROOM)).toBe(chat.rooms()[0])
})

describe('what the room list says of threads instead of its newest message', () => {
  const newest = (event_id: string, over: object = {}) => ({event_id, own: false, sender_label: null, kind: 'text', body: 'hi', timestamp: 9, ...over})
  const inbox = [notified('$one', 3), notified('$two', 4)]
  const about = async (listed: object, given: Given = {inbox}) => {
    const {chat} = await setUp({...given, listed}, false)
    await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
    return chat.room(ROOM)!.newOnlyInThreads
  }

  it('is how many replies are new, unless it shows the newest of them', async () => {
    expect(await about({latest_event: newest('$aside')})).toBe(2)
    expect(await about({latest_event: newest('$mine', {own: true})})).toBe(2)
    expect(await about({latest_event: newest('$two')})).toBe(0)
    expect(await about({latest_event: newest('$aside')}, {})).toBe(0)
  })

  it('is nothing while something is new in the room itself, also before what this person wrote last', async () => {
    expect(await about({unread: 1, latest_event: newest('$aside')})).toBe(0)
    expect(await about({unread: 1, latest_event: newest('$mine', {own: true})})).toBe(0)
  })

  /** The room and its newest message change at once, before anything is counted. */
  const comes = async (given: Given, reply: TimelineItemView) => {
    const list = () => all.emit({type: 'room_list_diff', subscription: 0, diffs: [{op: 'reset', values: [{...summary, latest_event: newest(reply.event_id!)}]}]})
    const all = await setUp({...given, listed: {latest_event: newest('$aside')}})
    await vi.waitFor(() => expect(all.chat.room(ROOM)!.newOnlyInThreads).toBe(1))
    all.emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'push_back', value: reply}]})
    list()
    return {chat: all.chat, listAgain: list}
  }

  it('knows a reply that the room has and that isn’t counted yet, so the row doesn’t change twice', async () => {
    const {chat} = await comes(both, item('3', {event_id: '$three', timestamp: 6, ...inThread}))
    expect(chat.room(ROOM)!.newOnlyInThreads).toBe(0)
  })

  it('takes that back when it turns out to be read, although no count changes', async () => {
    const elsewhere = notified('$other', 5, {thread_root: '$aside'})
    const {chat} = await comes({...both, inbox: [elsewhere], receipts: {thread: '$three'}}, item('3', {event_id: '$three', timestamp: 6, ...inThread}))
    expect(chat.room(ROOM)!.newOnlyInThreads).toBe(0)
    chat.messages(ROOM)
    await vi.waitFor(() => expect(chat.room(ROOM)!.newOnlyInThreads).toBe(1))
  })

  it('shows the words again when the newest message turns out to be new, although the number stays the same', async () => {
    const given: Given = {inbox: [notified('$one', 3)]}
    const {chat, emit} = await setUp({...given, listed: {latest_event: newest('$two')}}, false)
    await vi.waitFor(() => expect(chat.room(ROOM)!.newOnlyInThreads).toBe(1))
    given.inbox!.splice(0, 1, notified('$two', 4)) // the first was read elsewhere
    emit({type: 'inbox_changed'})
    await vi.waitFor(() => expect(chat.room(ROOM)!.newOnlyInThreads).toBe(0))
  })

  it('shows the words of what may be a reply that nobody was told of, in a quiet room that isn’t open', async () => {
    const quiet = {notification: {room: 'mentions', default: 'all'}}
    expect(await about({...quiet, latest_event: newest('$unheard')})).toBe(0)
    expect(await about({...quiet, latest_event: newest('$mine', {own: true})}, {inbox, receipts: {main: '$read'}})).toBe(2)
    expect(await about({...quiet, latest_event: newest('$read')}, {inbox, receipts: {main: '$read'}})).toBe(2)
  })

  it('goes by what was said before a program’s steps: the words of a new reply, or how many are new if that was read', async () => {
    const stored = ({event_id, sender, thread_root}: TimelineItemView, msgtype = 'm.text') => ({type: 'm.room.message', event_id, sender, content: {msgtype, 'm.relates_to': thread_root ? {rel_type: 'm.thread', event_id: thread_root} : undefined}})
    const step = item('3', {event_id: '$step', ...inThread})
    /** The room isn't open, so only what the device has stored tells what was said. */
    const shows = async (said: TimelineItemView[], expected: object) => {
      const {chat} = await setUp({inbox, room: said, events: () => [stored(step, 'm.notice'), ...said.toReversed().map(one => stored(one))], listed: {latest_event: newest('$step', {body: 'reading'})}}, false)
      await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
      await vi.waitFor(() => expect(chat.room(ROOM)).toMatchObject(expected))
    }
    await shows([aside, one, two], {preview: '2', newOnlyInThreads: 0})
    await shows([one, two, aside], {preview: '9', newOnlyInThreads: 2})
  })

  it('doesn’t take what a program says in passing for new, counted or not', async () => {
    const step = item('3', {event_id: '$step', timestamp: 5, ...inThread, content: {kind: 'message', msgtype: 'notice', body: 'x', html: null, edited: false}})
    const {chat, listAgain} = await comes(both, step)
    expect(chat.room(ROOM)!.newOnlyInThreads).toBe(1)
    chat.messages(ROOM)
    await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
    listAgain()
    expect(chat.room(ROOM)!.newOnlyInThreads).toBe(1)
  })
})

it('stops counting a reply that was deleted, also in a room that wasn’t opened', async () => {
  const inbox = [notified('$two', 4)]
  const {chat, emit} = await setUp({inbox}, false)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
  inbox.length = 0
  emit({type: 'inbox_changed'})
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(0))
})

it('doesn’t count in the room list what a room keeps quiet', async () => {
  const {chat} = await setUp(both)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
  expect(chat.room(ROOM)).toMatchObject({unread: 1, quietNews: true})
  expect(chat.threads.news(ROOM)).toMatchObject([{threadId: ROOT, notifying: 0}])
})

describe('what a program says in passing in a thread', () => {
  const notice = (id: string, timestamp: number) => item(id, {event_id: `$${id}`, timestamp, ...inThread, content: {kind: 'message', msgtype: 'notice', body: id, html: null, edited: false}})
  const steps = [notice('step', 5), notice('next', 6)]
  /** Until it can be read, it doesn't say which thread it's in. */
  const locked = (timestamp: number) => item('locked', {event_id: '$locked', timestamp, content: {kind: 'unable_to_decrypt'}})
  const elsewhere = (reply: TimelineItemView) => ({...reply, id: `${reply.id} elsewhere`, event_id: `${reply.event_id}-elsewhere`, thread_root: '$aside'})
  const loaded = (...items: TimelineItemView[]) => ({room: items, thread: items})
  const read = (id: string, unread: number, notifying = 0): Given => ({receipts: {thread: id}, counted: {unread, notifying, highlight: 0}})
  const counted = async (given: Given) => {
    const all = await setUp(given)
    await vi.waitFor(() => expect(all.chat.threads.settled()).toBe(true))
    return all
  }
  /** How much is new in the thread, and whether the room list has a mark for it. */
  const news = async (given: Given) => {
    const {chat} = await counted(given)
    return [chat.threads.unread(ROOM), chat.rooms()[0].quietNews]
  }

  it('isn’t new, and isn’t counted with what is', async () => {
    expect(await news(loaded(root, ...steps))).toEqual([0, false])
    expect(await news(loaded(root, two, ...steps))).toEqual([1, true])
    expect(await news({...loaded(root, two, ...steps), inbox: [notified('$two', 4)]})).toEqual([1, true])
  })

  it('isn’t new either where the engine counts, which is once the thread was read', async () => {
    expect(await news({...loaded(root, two, ...steps), ...read('$two', 2)})).toEqual([0, false])
    expect(await news({...loaded(root, two, ...steps), ...read('$step', 1)})).toEqual([0, false])
    expect(await news({...loaded(root, two, ...steps), ...read(ROOT, 3, 1)})).toEqual([1, true])
  })

  it('isn’t new when all that’s loaded says so, whether or not the thread’s first message is there', async () => {
    expect(await news(loaded({...root, timestamp: 3}, ...steps)), 'it began here').toEqual([0, false])
    expect(await news(loaded({...aside, timestamp: 1}, ...steps)), 'from before anything counts').toEqual([0, false])
    expect(await news(loaded(root, locked(2), ...steps)), 'and so is what can’t be decrypted').toEqual([0, false])
    expect(await news({...loaded(root, locked(2), one, ...steps), ...read('$one', 2)})).toEqual([0, false])
  })

  it('leaves the engine’s count alone where nothing is said in passing', async () => {
    expect(await news({...loaded(root, one, two), ...read('$one', 0)})).toEqual([0, false])
  })

  it('is new if the engine would notify about it', async () => {
    const inbox = [notified('$next', 6)]
    expect(await news({...loaded(root, ...steps), inbox})).toEqual([1, true])
    expect(await news({...loaded(root, ...steps), inbox, ...read(ROOT, 2)})).toEqual([1, true])
  })

  it.each<[string, Given]>([
    ['the engine counts only the newest ones', {...loaded(root, one, two, ...steps), ...read('$one', 1)}],
    ['the engine hasn’t counted them all yet', {...loaded(root, two, ...steps), ...read(ROOT, 1)}],
    ['the engine knows of one that isn’t loaded yet', {...loaded(root, one, ...steps), ...read('$one', 3)}],
    ['the engine would notify about one that it hasn’t counted yet', {...loaded(root, one, ...steps), ...read('$one', 2, 1)}],
    ['what was read isn’t loaded', {...loaded(aside, ...steps), ...read('$one', 2)}],
    ['more came in another thread', {...loaded(root, one, ...steps, ...steps.map(elsewhere)), ...read('$one', 3)}],
    ['it can’t be decrypted yet', {...loaded(root, one, locked(4), ...steps), ...read('$one', 1)}],
    ['it can’t be decrypted yet, and the thread was never read', loaded(root, locked(4), ...steps)],
    ['a clock is wrong', {...loaded(root, notice('ahead', 50), two, notice('step', 5)), ...read('$ahead', 2)}],
    ['the thread was never read and began before what’s loaded', {...loaded(item('line', {event_id: null, timestamp: 0}), aside, item('odd', {event_id: '$odd', timestamp: 1}), ...steps), roots: [item('0', {event_id: ROOT, thread_summary: {num_replies: 9, latest_event_id: '$next', latest_timestamp: 6, latest_sender: '@b:x'}})]}],
  ])('doesn’t hide a reply when %s', async (_, given) => {
    const [unread, isMarked] = await news(given)
    expect(unread).toBeGreaterThan(0)
    expect(isMarked).toBe(true)
  })

  const listed = item('0', {event_id: ROOT, thread_summary: {num_replies: 9, latest_event_id: '$later', latest_timestamp: 6, latest_sender: '@b:x'}})
  const knownThread = {...locked(4), ...inThread} as TimelineItemView
  /** For the thread, for the room, and in the room list. */
  const mayBeFewer = async (given: Given) => {
    const {chat} = await counted(given)
    return [chat.threads.mayBeFewer(ROOM, ROOT), chat.threads.mayBeFewer(ROOM), chat.rooms()[0].newInThreadsMayBeFewer]
  }
  it.each<[string, Given]>([
    ['what was read isn’t loaded', {...loaded(aside, ...steps), ...read('$one', 3, 1)}],
    ['the room isn’t open', {...read('$one', 3, 1), inbox: [notified('$two', 4)]}],
    ['it was never read, and not all of it can be', loaded(root, locked(4), ...steps)],
    ['one can’t be read, and only its thread is known', {...loaded(root, one, knownThread), ...read('$one', 1)}],
    ['one can’t be read, which notifies whatever it is', {...loaded(root, one, locked(4)), ...read('$one', 1, 1)}],
    ['the server doesn’t say what the last one is', {room: [aside], roots: [listed]}],
    ['one can’t be read, which notifies, in a thread that was never read', {...loaded(root, locked(4)), inbox: [notified('$locked', 4)]}],
    ['what was read is a reaction, and a program wrote there', {...loaded(root, one, ...steps), ...read('$reaction', 3, 1)}],
    ['what was read is a reaction, and the thread began before what’s loaded', {...loaded(aside, two), ...read('$reaction', 1)}],
    ['what was read is a reaction, and one can’t be read', {...loaded(root, two, locked(5)), ...read('$reaction', 1)}],
    ['what was read is a reaction, and the engine knows of more', {...loaded(root, two), ...read('$reaction', 2)}],
  ])('makes the number uncertain when %s', async (_, given) => {
    expect(await mayBeFewer(given)).toEqual([true, true, true])
  })
  it.each<[string, Given]>([
    ['all of it is loaded', {...loaded(root, two, ...steps), ...read(ROOT, 3, 1)}],
    ['no program said anything', {...loaded(root, one, two), ...read(ROOT, 2)}],
    ['all of it is loaded, and it was never read', loaded(root, two, ...steps)],
    ['each of them notifies, which a step doesn’t', {...read('$one', 1, 1), inbox: [notified('$two', 4)]}],
    ['nothing is new', loaded(root, ...steps)],
    ['what was read is a reaction, but all of the thread is here, and no program wrote there', {...loaded(root, one, two), ...read('$reaction', 1)}],
  ])('leaves the number certain when %s', async (_, given) => {
    expect(await mayBeFewer(given)).toEqual([false, false, false])
  })

  it('has no doubt about no number', async () => {
    const newest = {event_id: '$two', own: false, sender_label: null, kind: 'text', body: 'hi', timestamp: 4}
    const {chat} = await counted({...read('$one', 3, 1), inbox: [notified('$two', 4)], listed: {latest_event: newest}})
    expect(chat.room(ROOM)).toMatchObject({newOnlyInThreads: 0, newInThreadsMayBeFewer: false})
    expect(chat.threads.mayBeFewer(ROOM)).toBe(true)
  })

  it('says so too while the server hasn’t heard yet what was read here', async () => {
    const roots: TimelineItemView[] = []
    const {chat, only} = await counted({...loaded(root, one, two), ...read(ROOT, 2, 2), roots, more: null, inbox: [notified('$one', 2), notified('$two', 4)]})
    await only.reading.markRead(ROOM)
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(0))
    roots.push(listed)
    await chat.threads.list(ROOM)
    await vi.waitFor(() => expect([chat.threads.unread(ROOM), chat.threads.mayBeFewer(ROOM)]).toEqual([1, true]))
  })

  it('gives the number once the replies have come, when the engine’s count came first', async () => {
    const {chat, emit} = await counted({...loaded(aside, ...steps), ...read('$one', 62, 1), inbox: [notified('$two', 4)]})
    expect([chat.threads.unread(ROOM), chat.threads.mayBeFewer(ROOM)]).toEqual([62, true])
    const many = Array.from({length: 60}, (_, i) => notice(`${i}`, 5))
    emit({type: 'timeline_diff', subscription: 1, diffs: [...many, two, one, root].map(value => ({op: 'push_front', value}))})
    chat.messages(ROOM)
    await vi.waitFor(() => expect([chat.threads.unread(ROOM), chat.threads.mayBeFewer(ROOM)]).toEqual([1, false]))
    expect(chat.messages(ROOM)[0].thread).toMatchObject({unread: 1, mayBeFewer: false})
  })

  it('is new once it’s edited into an answer', async () => {
    const {chat, emit} = await counted({...loaded(root, one, notice('step', 5)), ...read('$one', 1)})
    expect(chat.threads.unread(ROOM)).toBe(0)
    emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'set', index: 2, value: item('step', {event_id: '$step', timestamp: 5, ...inThread})}]})
    chat.messages(ROOM)
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
  })

  describe('after reading here, when clocks disagree', () => {
    const early = item('early', {event_id: '$early', timestamp: 3, ...inThread})
    /** How much is new when something comes after `two` was read here, which the server hasn't heard yet. */
    const newAfter = async (room: TimelineItemView[], diff: object) => {
      const {chat, only, emit} = await setUp({room, thread: [root, one, two]})
      await only.reading.markRead(ROOM)
      await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
      emit({type: 'timeline_diff', subscription: 1, diffs: [diff]})
      chat.messages(ROOM)
      await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
      return chat.threads.unread(ROOM)
    }

    it.each<[string, TimelineItemView[]]>([
      ['the thread began', [root, one, two]],
      ['the first that’s loaded says that it’s from later', [item('ahead', {event_id: '$ahead', timestamp: 9}), two]],
      ['what can’t be decrypted came before, and says that it’s from later', [root, one, locked(9), two]],
    ])('counts an answer that says it’s from before, but not a step, where %s', async (_, room) => {
      expect(await newAfter(room, {op: 'append', values: [early, ...steps]})).toBe(1)
      expect(await newAfter(room, {op: 'append', values: steps})).toBe(0)
    })

    it.each<[string, object]>([
      ['it can’t be decrypted, and says that it’s from before', {op: 'append', values: [locked(3), ...steps]}],
      ['the first after a gap says that it’s from before', {op: 'reset', values: [item('behind', {event_id: '$behind', timestamp: 3}), ...steps]}],
    ])('doesn’t hide an answer when %s', async (_, diff) => {
      expect(await newAfter([root, one, two], diff)).toBeGreaterThan(0)
    })
  })

  describe('in a room that nobody looks at, and that doesn’t notify', () => {
    beforeEach(() => void vi.useFakeTimers({toFake: ['setInterval', 'clearInterval']}))
    afterEach(() => void vi.useRealTimers())
    /** Once the room has been counted again, which it is once in any case. */
    const forAWhile = async (given: Given) => {
      const all = await counted(given)
      vi.advanceTimersByTime(10_000)
      await vi.waitFor(() => expect(all.chat.threads.settled()).toBe(true))
      expect(all.chat.threads.unread(ROOM)).toBe(0)
      return all
    }

    it.each<[string, Given]>([['was read', read('$one', 2)], ['was never read', {}]])('doesn’t hide a reply that comes later in a thread that %s', async (_, given) => {
      const {chat, emit} = await forAWhile({...loaded(root, one, ...steps), ...given})
      emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'push_back', value: item('late', {event_id: '$late', timestamp: 7, ...inThread})}]})
      vi.advanceTimersByTime(10_000)
      await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
      chat.dispose()
    })

    it('looks again when the engine hasn’t counted it by then', async () => {
      const given = {...loaded(root, one), ...read('$one', 0)}
      const {chat, emit} = await forAWhile(given)
      emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'push_back', value: two}]})
      vi.advanceTimersByTime(10_000)
      await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
      given.counted!.unread = 1
      vi.advanceTimersByTime(10_000)
      await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
      chat.dispose()
    })

    it('doesn’t hide one that only the engine knows of', async () => {
      const given = {...loaded(root, one, ...steps), ...read('$one', 2)}
      const {chat} = await forAWhile(given)
      given.counted!.unread = 3
      vi.advanceTimersByTime(10_000)
      await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(3))
      chat.dispose()
    })
  })
})

it('begins to count anew when someone signs in', async () => {
  localStorage.setItem('achat.threads', JSON.stringify({deviceId: 'another', at: SINCE}))
  const {chat, only} = await setUp(both)
  expect(await only.reading.firstUnread(ROOM)).toBeNull()
  expect(chat.threads.unread(ROOM)).toBe(0)
})

it('counts nothing any more as soon as a thread is read here', async () => {
  const {chat, only, markRead} = await setUp(both)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
  await only.reading.markRead(ROOM)
  expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$two', thread_root: ROOT}]])
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(0))
  expect(inRoom(chat)[0]).toEqual([ROOT, thread({unread: 0})])
})

it('marks a room read up to the last message in the room, not the one in a thread after it', async () => {
  const {chat, markRead} = await setUp(both)
  await chat.reading.markRead(ROOM)
  expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$aside', fully_read: true}]])
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
})

describe('after a while', () => {
  beforeEach(() => void vi.useFakeTimers({toFake: ['setInterval', 'clearInterval']}))
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })
  const later = () => vi.advanceTimersByTime(10_000)

  it('notices that another device has read a thread', async () => {
    const given: Given = {...both, receipts: {}}
    const {chat} = await setUp(given)
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
    later() // it always counts a second time
    await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
    given.receipts!.thread = '$two'
    later()
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(0))
    chat.dispose()
  })

  it('finds a reply after what was read here once the server has heard of that, though its time is before', async () => {
    const given: Given = {inbox: [notified('$ahead', 9), notified('$two', 4)], receipts: {}, counted: {unread: 0, notifying: 0, highlight: 0}}
    const {chat} = await setUp(given, false)
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(2))
    await chat.threads.markAllRead(ROOM)
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(0))
    for (let i = 0; i < 2; i++) { // it takes a while
      later()
      await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
      expect(chat.threads.unread(ROOM)).toBe(0)
    }
    Object.assign(given.receipts!, {thread: '$ahead', threadAt: 9})
    Object.assign(given.counted!, {unread: 1, notifying: 1})
    later()
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
    chat.dispose()
  })

  it('marks a thread read by pressing as often as there are replies with wrong clocks, in a room that wasn’t opened', async () => {
    // The server has them in this order.
    const order = ['$ahead', '$further', '$last']
    const given: Given = {inbox: [notified('$ahead', 8), notified('$further', 9), notified('$last', 4)], receipts: {}, counted: {unread: 0, notifying: 0, highlight: 0}}
    const {chat, markRead} = await setUp(given, false)
    const times: Record<string, number> = {$ahead: 8, $further: 9, $last: 4}
    /** The server never goes back. */
    const hear = () => {
      const marked = (markRead.mock.calls as unknown as [{event_id: string}][]).at(-1)![0].event_id
      const read = Math.max(order.indexOf(marked), order.indexOf(given.receipts!.thread ?? ''))
      Object.assign(given.receipts!, {thread: order[read], threadAt: times[order[read]]})
      Object.assign(given.counted!, {unread: 2 - read, notifying: 2 - read})
    }
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(3))
    await chat.threads.markAllRead(ROOM)
    hear()
    later()
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
    for (let i = 0; i < 2; i++) { // one of them is from before what was read, which only the server knows
      await chat.threads.markAllRead(ROOM)
      hear()
      later()
      await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
    }
    expect((markRead.mock.calls as unknown as [{event_id: string}][]).map(([{event_id}]) => event_id)).toEqual(['$further', '$ahead', '$last'])
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(0))
    chat.dispose()
  })

  it('marks older replies too once the server can say where reading began, though nothing new comes', async () => {
    let failures = 4
    const source = {get origin_server_ts() { if (failures-- > 0) throw new Error('busy'); return 1 }}
    const {chat, eventSource} = await setUp({room: [root, one, aside], thread: [root, one], receipts: {main: '$seen'}, source})
    await vi.waitFor(() => expect(eventSource).toHaveBeenCalled())
    expect(chat.threads.unread(ROOM)).toBe(0)
    for (let i = 0; i < 20; i++) {
      later()
      await new Promise(resolve => setImmediate(resolve))
    }
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
    chat.dispose()
  })

  it('marks the same reply again when the server didn’t hear of it, not one whose clock is ahead', async () => {
    const given: Given = {inbox: [notified('$ahead', 9), notified('$two', 4)], receipts: {thread: '$ahead', threadAt: 9}, counted: {unread: 1, notifying: 1, highlight: 0}}
    const {chat, markRead} = await setUp(given, false)
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
    markRead.mockRejectedValueOnce(new Error('no connection'))
    await expect(chat.threads.markAllRead(ROOM)).rejects.toThrow('no connection')
    later()
    await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
    await chat.threads.markAllRead(ROOM)
    const marked = (markRead.mock.calls as unknown as [{event_id: string}][]).map(([{event_id}]) => event_id)
    expect(marked.length).toBeGreaterThan(1)
    expect(new Set(marked)).toEqual(new Set(['$two']))
    chat.dispose()
  })

  it('asks where reading began until the server can say, but less and less often', async () => {
    let broken = true
    const source = {get origin_server_ts() { if (broken) throw new Error('busy'); return 1 }}
    const {chat, eventSource} = await setUp({...both, receipts: {main: '$seen'}, source})
    const wait = async () => {
      later()
      await new Promise(resolve => setImmediate(resolve))
    }
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
    for (let i = 0; i < 130; i++) await wait()
    const before = eventSource.mock.calls.length
    expect(before).toBeLessThan(12)
    broken = false
    for (let i = 0; i < 31; i++) await wait()
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(2))
    expect(eventSource).toHaveBeenCalledTimes(before + 1)
    chat.dispose()
  })

  it('asks again for older threads with something new when the server couldn’t say', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const summed = item('0', {...root, thread_summary: {num_replies: 1, latest_event_id: '$two', latest_timestamp: 4, latest_sender: '@b:x'}})
    const {chat, listThreads} = await setUp({room: [aside], roots: [summed]}, false)
    listThreads.mockRejectedValueOnce(new Error('busy'))
    await vi.waitFor(() => {
      expect(chat.messages(ROOM)).toHaveLength(1)
      expect(listThreads).toHaveBeenCalledTimes(1)
    })
    await new Promise(resolve => setImmediate(resolve))
    expect(chat.threads.unread(ROOM)).toBe(0)
    later()
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
    later()
    expect(listThreads).toHaveBeenCalledTimes(2)
    chat.dispose()
    warn.mockRestore()
  })

  it('finds out where reading began once the server can say', async () => {
    let broken = true
    const source = {get origin_server_ts() { if (broken) throw new Error('busy'); return 1 }}
    const {chat} = await setUp({...both, receipts: {main: '$seen'}, source})
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
    broken = false
    later()
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(2))
    chat.dispose()
  })

  it('looks again for replies to tell about when the engine couldn’t say', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let broken = true
    const {chat} = await setUp({inbox: [notified('$two', 4)], looking: () => { if (broken) throw new Error('busy') }}, false)
    await vi.waitFor(() => expect(warn).toHaveBeenCalled())
    broken = false
    later()
    await vi.waitFor(() => expect(chat.rooms()[0].unread).toBe(2))
    chat.dispose()
    warn.mockRestore()
  })

  it.each(['looking', 'counting'] as const)('doesn’t say that everything new is counted after %s failed, or notifications of unread replies would go', async what => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let broken = true
    const {chat} = await setUp({inbox: [notified('$two', 4)], [what]: () => { if (broken) throw new Error('busy') }}, false)
    await vi.waitFor(() => expect(warn).toHaveBeenCalled())
    await new Promise(resolve => setImmediate(resolve))
    expect(chat.threads.settled()).toBe(false)
    warn.mockClear()
    later()
    await vi.waitFor(() => expect(warn, 'it fails once more').toHaveBeenCalled())
    await new Promise(resolve => setImmediate(resolve))
    broken = false
    later()
    await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
    expect(chat.threads.news(ROOM)).toMatchObject([{threadId: ROOT, notifying: 1}])
    chat.dispose()
    warn.mockRestore()
  })

  /** A room in which the server can't list threads, asked about once. */
  const unlistable = async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const given = await setUp({room: [aside]}, false)
    given.listThreads.mockRejectedValue(new Error('busy'))
    given.chat.messages(ROOM)
    await vi.waitFor(() => {
      expect(given.chat.messages(ROOM)).toHaveLength(1)
      expect(given.listThreads).toHaveBeenCalledTimes(1)
    })
    const settle = () => new Promise(resolve => setImmediate(resolve))
    await settle()
    return {...given, afterTimes: async (times: number) => {
      for (let i = 0; i < times; i++) {
        later()
        await settle()
      }
      return given.listThreads.mock.calls.length
    }}
  }

  it('asks a server that can’t list threads less and less often, but goes on', async () => {
    const {chat, afterTimes} = await unlistable()
    const [anHour, fiveMinutes] = [360, 30]
    expect(await afterTimes(3), 'soon at first').toBe(3)
    const byThen = await afterTimes(anHour)
    expect(byThen).toBeLessThan(20)
    expect(await afterTimes(fiveMinutes + 1)).toBeGreaterThan(byThen)
    chat.dispose()
  })

  it('doesn’t go on asking for the threads of a room that was left', async () => {
    const {chat, emit, afterTimes} = await unlistable()
    emit({type: 'room_list_diff', subscription: 0, diffs: [{op: 'set', index: 0, value: {...summary, state: 'left'}}]})
    expect(await afterTimes(3)).toBe(1)
    chat.dispose()
  })

  it('counts nothing more once the chat has ended, even if the server answers only then', async () => {
    const counting = vi.fn()
    const {chat, listThreads} = await setUp({room: [aside], counting}, false)
    let answer: (listed: Awaited<ReturnType<typeof listThreads>>) => void = () => {}
    listThreads.mockReturnValueOnce(new Promise(resolve => { answer = resolve }))
    await vi.waitFor(() => {
      expect(chat.messages(ROOM)).toHaveLength(1)
      expect(listThreads).toHaveBeenCalled()
    })
    counting.mockClear() // of who looks how far the room was read
    chat.dispose()
    answer({roots: [item('0', {...root, thread_summary: {num_replies: 1, latest_event_id: '$two', latest_timestamp: 4, latest_sender: '@b:x'}})], next_batch: null})
    await new Promise(resolve => setImmediate(resolve))
    expect(counting).not.toHaveBeenCalled()
  })

  it('counts again when the engine didn’t know of a reply yet', async () => {
    const counted = {unread: 0, notifying: 0, highlight: 0}
    const {chat} = await setUp({...both, receipts: {thread: '$one'}, counted})
    await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
    expect(chat.threads.unread(ROOM)).toBe(0)
    counted.unread = 1
    later()
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
    chat.dispose()
  })

  it('counts again when the engine couldn’t', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let broken = true
    const counted = {unread: 0, notifying: 0, highlight: 0}
    const {chat} = await setUp({...both, receipts: {thread: '$one'}, counted, counting: () => { if (broken) throw new Error('busy') }})
    await vi.waitFor(() => expect(warn).toHaveBeenCalled())
    broken = false
    counted.unread = 1
    later()
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
    chat.dispose()
    warn.mockRestore()
  })
})

it('goes on counting a reply that the list no longer has, until it’s deleted', async () => {
  const {chat, listThreads, emit} = await setUp(both)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
  expect(listThreads).toHaveBeenCalledTimes(1)
  const show = (...values: TimelineItemView[]) => {
    emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'reset', values}]})
    chat.messages(ROOM)
  }
  const newest = item('20', {event_id: '$newest', timestamp: 9})
  show(newest)
  await vi.waitFor(() => expect(chat.messages(ROOM)).toHaveLength(1))
  expect(listThreads, 'after a gap there can be replies in between that nothing shows').toHaveBeenCalledTimes(2)
  await chat.threads.markAllRead('!elsewhere:x') // by then it has counted
  expect(chat.threads.unread(ROOM)).toBe(1)
  show(root, item('2', {event_id: '$two', content: {kind: 'redacted'}}), newest)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(0))
})

it('finds new replies further back than what a room loads when it opens', async () => {
  const about = {num_replies: 3, latest_event_id: '$last', latest_timestamp: 8, latest_sender: '@b:x'}
  const far = item('0', {event_id: ROOT, thread_summary: about})
  const roots = [far]
  const {chat} = await setUp({room: [aside], roots})
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
  expect(chat.threads.news(ROOM)).toMatchObject([{threadId: ROOT, at: 8}])
  roots[0] = item('0', {event_id: ROOT, thread_summary: {...about, num_replies: 0, latest_event_id: null}})
  await chat.threads.list(ROOM)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM), 'the only reply was deleted').toBe(0))
})

it('believes the engine about what came after reading here, whatever the time says', async () => {
  const given: Given = {...both, receipts: {thread: '$one'}, counted: {unread: 1, notifying: 1, highlight: 0}}
  const {chat, only, emit} = await setUp(given)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
  await only.reading.markRead(ROOM)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(0))
  given.receipts!.thread = '$two'
  emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'push_back', value: item('3', {event_id: '$early', timestamp: 3, ...inThread})}]})
  chat.messages(ROOM)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
})

it('counts a reply whose time is before what was read here, once the engine knows of something read later', async () => {
  const given: Given = {...both, receipts: {thread: '$one'}, counted: {unread: 1, notifying: 1, highlight: 0}}
  const {chat, only, emit} = await setUp(given)
  await only.reading.markRead(ROOM)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(0))
  given.receipts!.thread = '$mine' // written on another device
  const news = [item('3', {event_id: '$mine', timestamp: 5, ...mine, ...inThread}), item('4', {event_id: '$early', timestamp: 3, ...inThread})]
  emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'append', values: news}]})
  chat.messages(ROOM)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
})

it.each([
  ['what was read here, once the server has heard of that', {thread: '$two', threadAt: 4}],
  ['what was written on another device', {thread: '$mine', threadAt: 6}],
])('counts all that came after %s, in a room that isn’t open', async (_, receipt) => {
  const given: Given = {inbox: [notified('$two', 4)], receipts: {}, counted: {unread: 0, notifying: 0, highlight: 0}}
  const {chat, emit} = await setUp(given, false)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
  await chat.threads.markAllRead(ROOM)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(0))
  Object.assign(given.receipts!, receipt)
  Object.assign(given.counted!, {unread: 2, notifying: 1}) // one of them doesn't notify
  given.inbox!.push(notified('$three', 7))
  emit({type: 'inbox_changed'})
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(2))
})

it('begins in a room’s threads where the room was read last, if that was before', async () => {
  const {chat} = await setUp({...both, receipts: {main: '$seen'}, source: {origin_server_ts: 1}})
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(2))
  const again = await setUp({...both, receipts: {main: '$two'}, source: {origin_server_ts: 4}})
  await vi.waitFor(() => expect(again.chat.threads.unread(ROOM), 'reading the room later says nothing about its threads').toBe(2))
})

it('says when everything new is counted', async () => {
  const {chat, emit} = await setUp({inbox: [notified('$two', 4)]}, false)
  expect(chat.threads.settled()).toBe(false)
  const heard = vi.fn()
  chat.subscribe(() => chat.threads.settled() && heard(chat.rooms()[0].unread))
  await vi.waitFor(() => expect(heard).toHaveBeenCalled())
  expect(heard.mock.calls[0]).toEqual([2])
  emit({type: 'inbox_changed'})
  expect(chat.threads.settled(), 'it has to look what that was').toBe(false)
})

it('doesn’t say that everything new is counted while it still has to look what came last', async () => {
  const answers: (() => void)[] = []
  const inbox: object[] = []
  const {chat, emit} = await setUp({inbox, looking: () => new Promise(resolve => answers.push(resolve))}, false)
  await vi.waitFor(() => expect(answers).toHaveLength(2))
  inbox.push(notified('$two', 4))
  emit({type: 'inbox_changed'})
  answers.splice(0).forEach(answer => answer())
  await vi.waitFor(() => expect(answers).toHaveLength(2))
  await new Promise(resolve => setImmediate(resolve))
  expect(chat.threads.settled()).toBe(false)
  answers.forEach(answer => answer())
  await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
  expect(chat.threads.news(ROOM)).toMatchObject([{eventId: '$two'}])
})

it('doesn’t mark a room read of which only threads have been seen', async () => {
  const {chat, markRead} = await setUp({room: [one, two], thread: []}, false)
  chat.messages(ROOM)
  await new Promise(resolve => setTimeout(resolve))
  await chat.reading.markRead(ROOM)
  expect(markRead).not.toHaveBeenCalled()
})

it('marks all threads read when asked to', async () => {
  const {chat, markRead} = await setUp({...both, inbox: [notified('$three', 9)]})
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(2))
  await chat.threads.markAllRead(ROOM)
  expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$three', thread_root: ROOT}]])
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(0))
})

it('doesn’t mark a reply that came after the others were counted, because nobody was told of it', async () => {
  const {chat, markRead, emit} = await setUp(both)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
  for (const subscription of [1, 2]) emit({type: 'timeline_diff', subscription, diffs: [{op: 'push_back', value: item('3', {event_id: '$three', timestamp: 6, ...inThread})}]})
  chat.messages(ROOM)
  await chat.threads.markAllRead(ROOM)
  expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$two', thread_root: ROOT}]])
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
})

it('doesn’t mark a reply of which only the server’s list tells, and the engine didn’t count it', async () => {
  const roots = [item('0', {event_id: ROOT, thread_summary: {num_replies: 2, latest_event_id: '$unsynced', latest_timestamp: 8, latest_sender: '@b:x'}})]
  const {chat, markRead, listThreads} = await setUp({inbox: [notified('$loud', 7)], receipts: {thread: '$seen', threadAt: 5}, counted: {unread: 1, notifying: 1, highlight: 0}, roots}, false)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
  await vi.waitFor(() => expect(listThreads).toHaveBeenCalled())
  await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
  await chat.threads.markAllRead(ROOM)
  expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$loud', thread_root: ROOT}]])
})

it('still marks what was counted when the server’s list has told of a newer one meanwhile', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const listing = (latest: string, at: number) => [item('0', {event_id: ROOT, thread_summary: {num_replies: 2, latest_event_id: latest, latest_timestamp: at, latest_sender: '@b:x'}})]
  let isBusy = false
  const {chat, markRead, listThreads} = await setUp({roots: listing('$two', 4), counting: () => { if (isBusy) throw new Error('busy') }}, false)
  await chat.threads.list(ROOM)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
  await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
  isBusy = true
  listThreads.mockResolvedValue({roots: listing('$newer', 9), next_batch: null} as never)
  await chat.threads.list(ROOM)
  await chat.threads.markAllRead(ROOM)
  expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$two', thread_root: ROOT}]])
})

it('marks the one before when the last that was counted has been deleted since', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const three = item('3', {event_id: '$three', timestamp: 5, ...inThread})
  let isBusy = false
  const {chat, markRead, emit} = await setUp({room: [root, two, three], thread: [root, two, three], counting: () => { if (isBusy) throw new Error('busy') }})
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(2))
  isBusy = true
  emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'set', index: 2, value: item('3', {event_id: '$three', timestamp: 5, content: {kind: 'redacted'}})}]})
  chat.messages(ROOM)
  await chat.threads.markAllRead(ROOM)
  expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$two', thread_root: ROOT}]])
})

it('tells the server again by itself that a thread was read, when that failed for now', async () => {
  const {chat, markRead} = await setUp(both)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
  markRead.mockRejectedValueOnce(new EngineError('timeline.mark_read', '{"code":"unavailable"}'))
  await expect(chat.threads.markAllRead(ROOM)).rejects.toThrow()
  await vi.waitFor(() => expect(chat.threads.unread(ROOM), 'here it’s read').toBe(0))
  for (let i = 0; i < 3; i++) document.dispatchEvent(new Event('visibilitychange'))
  await vi.waitFor(() => expect(markRead).toHaveBeenCalledTimes(2))
  expect(markRead).toHaveBeenLastCalledWith({room_id: ROOM, event_id: '$two', thread_root: ROOT})
  await new Promise(resolve => setImmediate(resolve))
  document.dispatchEvent(new Event('visibilitychange'))
  expect(markRead, 'once it worked, no more').toHaveBeenCalledTimes(2)
})

it('shows a new reply after one that says it’s from an hour ahead was read, though the server hasn’t heard of that', async () => {
  const ahead = Date.now() + 3_600_000
  const inbox = [notified('$ahead', ahead)]
  const {chat, markRead, emit} = await setUp({inbox}, false)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
  markRead.mockReturnValue(new Promise(() => {}))
  void chat.threads.markAllRead(ROOM)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM), 'nor is that one itself new again').toBe(0))
  inbox.push(notified('$new', Date.now() + 1000))
  emit({type: 'inbox_changed'})
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
})

it('goes on showing a thread as read after achat was closed before the server heard of it', async () => {
  const closed = await setUp(both)
  await vi.waitFor(() => expect(closed.chat.threads.unread(ROOM)).toBe(1))
  closed.markRead.mockReturnValue(new Promise(() => {}))
  void closed.chat.threads.markAllRead(ROOM)
  await vi.waitFor(() => expect(closed.markRead).toHaveBeenCalled())
  closed.chat.dispose()
  const {chat, markRead} = await setUp(both)
  await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
  expect(chat.threads.unread(ROOM)).toBe(0)
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.waitFor(() => expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$two', thread_root: ROOT}]]))
})

describe('a thread that was read before achat was closed, and on another device since', () => {
  const [inbox, hour] = [[notified('$one', 3), notified('$two', 4)], 3_600_000]
  /** What the server hears after the next start, in a room that isn't open. */
  const toldAfter = async (receipts: Given['receipts']) => {
    vi.useFakeTimers({toFake: ['Date', 'setTimeout', 'clearTimeout']})
    onTestFinished(() => void vi.useRealTimers())
    const closed = await setUp({inbox}, false)
    await vi.waitFor(() => expect(closed.chat.threads.unread(ROOM)).toBe(2))
    closed.markRead.mockReturnValue(new Promise(() => {}))
    void closed.chat.threads.markAllRead(ROOM)
    await vi.waitFor(() => expect(closed.markRead).toHaveBeenCalled())
    closed.chat.dispose()
    const {chat, markRead} = await setUp({inbox, receipts, counted: {unread: 1, notifying: 1, highlight: 0}}, false)
    await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(1000)
    return (markRead.mock.calls as unknown as [{event_id: string}][]).map(([{event_id}]) => event_id)
  }

  // The engine gives the time of reading where it can't load the message, and doesn't say so.
  it('is told where that was only an earlier reply, whatever time the engine has for it', async () => {
    expect(await toldAfter({thread: '$one', threadAt: hour})).toEqual(['$two'])
  })

  it('isn’t told where that was the same reply', async () => {
    expect(await toldAfter({thread: '$two', threadAt: 4})).toEqual([])
  })
})

it('marks the same one when it’s pressed again after a failure, not an earlier one that says it’s from later', async () => {
  const receipts: Given['receipts'] = {thread: '$seen', threadAt: 1}
  const {chat, markRead} = await setUp({room: [root, two], thread: [root, two], inbox: [notified('$new', 2)], receipts, counted: {unread: 1, notifying: 1, highlight: 0}})
  const press = async () => {
    await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
    await chat.threads.markAllRead(ROOM).catch(() => {})
  }
  await press()
  Object.assign(receipts, {thread: '$two', threadAt: 4})
  document.dispatchEvent(new Event('visibilitychange'))
  markRead.mockRejectedValueOnce(new Error('it failed'))
  await press()
  await press()
  expect((markRead.mock.calls as unknown as [{event_id: string}][]).map(([{event_id}]) => event_id)).toEqual(['$two', '$new', '$new'])
})

it('doesn’t tell the server of an earlier place once another device has read further', async () => {
  vi.useFakeTimers({toFake: ['Date', 'setTimeout', 'clearTimeout']})
  onTestFinished(() => void vi.useRealTimers())
  const receipts: Given['receipts'] = {}
  const three = item('3', {event_id: '$three', timestamp: 5, ...inThread})
  const {chat, markRead, emit} = await setUp({room: [root, two], thread: [root, two], receipts})
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
  markRead.mockRejectedValueOnce(new EngineError('timeline.mark_read', '{"code":"rate_limited","retry_after_ms":1}'))
  await expect(chat.threads.markAllRead(ROOM)).rejects.toThrow()
  emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'push_back', value: three}]})
  chat.messages(ROOM)
  Object.assign(receipts, {thread: '$three', threadAt: 5})
  chat.threads.list(ROOM).catch(() => {})
  emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'push_back', value: item('4', {event_id: '$four', timestamp: 6, ...inThread})}]})
  chat.messages(ROOM) // that has it counted again
  await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
  await vi.advanceTimersByTimeAsync(5)
  document.dispatchEvent(new Event('visibilitychange'))
  await new Promise(resolve => setImmediate(resolve))
  expect(markRead).toHaveBeenCalledTimes(1)
})

it('marks a last reply that didn’t notify too, in a room that wasn’t opened', async () => {
  const roots = [item('0', {event_id: ROOT, thread_summary: {num_replies: 2, latest_event_id: '$quiet', latest_timestamp: 8, latest_sender: '@b:x'}})]
  const {chat, markRead, listThreads} = await setUp({inbox: [notified('$loud', 7)], receipts: {thread: '$seen', threadAt: 5}, counted: {unread: 2, notifying: 1, highlight: 0}, roots}, false)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(2))
  await vi.waitFor(() => expect(chat.threads.news(ROOM)).toMatchObject([{at: 8}]))
  const recount = async () => {
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
  }
  await recount()
  expect(listThreads, 'its own answer is no reason to ask again').toHaveBeenCalledTimes(1)
  const asked = listThreads.mock.calls.length
  for (let i = 0; i < 5; i++) await recount()
  expect(listThreads, 'not again as long as nothing changes').toHaveBeenCalledTimes(asked)
  await chat.threads.markAllRead(ROOM)
  expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$quiet', thread_root: ROOT}]])
})

it('shows a quiet reply in a room that isn’t open as new, also if the engine never heard that the one before was read', async () => {
  localStorage.setItem(`achat.mark @me:x ${ROOM} ${ROOT}`, JSON.stringify({eventId: '$loud', at: 7, isPrivate: false, isTold: true}))
  const roots = [item('0', {event_id: ROOT, thread_summary: {num_replies: 2, latest_event_id: '$quiet', latest_timestamp: 8, latest_sender: '@b:x'}})]
  const {chat} = await setUp({inbox: [notified('$loud', 7)], receipts: {thread: '$seen', threadAt: 5}, counted: {unread: 2, notifying: 1, highlight: 0}, roots}, false)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
})

describe('asking for the threads of rooms that aren’t open', () => {
  const latest = (event_id: string) => ({event_id, own: false, sender_label: null, kind: 'text', body: 'hi', timestamp: 9})
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const recount = async () => {
    document.dispatchEvent(new Event('visibilitychange'))
    await settle()
  }

  it('is done for a few at once', async () => {
    const rooms = Array.from({length: 80}, (_, i) => `!room${i}:x`)
    const {chat, listThreads, emit} = await setUp({inbox: rooms.map((room_id, i) => notified(`$loud${i}`, 7, {room_id}))}, false)
    let [running, most] = [0, 0]
    listThreads.mockImplementation(async () => {
      most = Math.max(most, ++running)
      await settle()
      running--
      return {roots: [], next_batch: null}
    })
    emit({type: 'room_list_diff', subscription: 0, diffs: [{op: 'reset', values: rooms.map(room_id => ({...summary, room_id}))}]})
    await recount()
    await vi.waitFor(() => expect(listThreads).toHaveBeenCalledTimes(80))
    expect(most).toBe(3)
    chat.dispose()
  })

  it('waits for all of them as long as the server asks', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.useFakeTimers({toFake: ['Date', 'setInterval', 'clearInterval']})
    onTestFinished(() => { vi.useRealTimers() })
    const rooms = Array.from({length: 20}, (_, i) => `!room${i}:x`)
    const {chat, listThreads, emit} = await setUp({inbox: rooms.map((room_id, i) => notified(`$loud${i}`, 7, {room_id}))}, false)
    listThreads.mockRejectedValue(new EngineError('timeline.list_threads', '{"code":"rate_limited","retry_after_ms":60000}'))
    emit({type: 'room_list_diff', subscription: 0, diffs: [{op: 'reset', values: rooms.map(room_id => ({...summary, room_id}))}]})
    const pass = async () => {
      vi.advanceTimersByTime(10_000)
      await settle()
      await settle()
    }
    await recount()
    await vi.waitFor(() => expect(listThreads).toHaveBeenCalled())
    for (let i = 0; i < 4; i++) await pass()
    expect(listThreads.mock.calls.length).toBeLessThanOrEqual(3)
    listThreads.mockReset().mockResolvedValue({roots: [], next_batch: null} as never)
    for (let i = 0; i < 5; i++) await pass()
    await vi.waitFor(() => expect(listThreads).toHaveBeenCalledTimes(20))
    chat.dispose()
  })

  it.each([['isn’t open', false], ['is open', true]])('is done again when it took too long, in a room that %s', async (_, look) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.useFakeTimers({toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']})
    onTestFinished(() => { vi.useRealTimers() })
    const {chat, listThreads} = await setUp({room: [aside], inbox: [notified('$loud', 7)]}, false)
    listThreads.mockReturnValueOnce(new Promise(() => {}))
    if (look) chat.messages(ROOM)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(listThreads).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(listThreads).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(600_000)
    expect(listThreads, 'and once it’s answered, no more').toHaveBeenCalledTimes(2)
    chat.dispose()
  })

  it('still learns from an answer that comes after it was given up', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.useFakeTimers({toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']})
    onTestFinished(() => { vi.useRealTimers() })
    const {chat, listThreads} = await setUp({inbox: [notified('$loud', 7)]}, false)
    const late = Promise.withResolvers<Awaited<ReturnType<typeof listThreads>>>()
    listThreads.mockReturnValueOnce(late.promise).mockReturnValue(new Promise(() => {}))
    await vi.advanceTimersByTimeAsync(35_000)
    expect(chat.threads.unread(ROOM)).toBe(1)
    late.resolve({roots: [item('0', {event_id: ROOT, thread_summary: {num_replies: 2, latest_event_id: '$quiet', latest_timestamp: 8, latest_sender: '@b:x'}})], next_batch: null})
    await vi.advanceTimersByTimeAsync(0)
    expect(chat.threads.unread(ROOM)).toBe(2)
    chat.dispose()
  })

  it('isn’t done again for what a program says in passing, but for an answer', async () => {
    const counted = {unread: 1, notifying: 1, highlight: 0}
    const step = (n: number) => ({type: 'm.room.message', event_id: `$step${n}`, sender: '@b:x', content: {msgtype: 'm.notice', body: 'hi', 'm.relates_to': {rel_type: 'm.thread', event_id: ROOT}}, origin_server_ts: 9})
    const said = {type: 'm.room.message', event_id: '$loud', sender: '@b:x', content: {msgtype: 'm.text', body: 'hi'}, origin_server_ts: 7}
    let events: object[] = [said]
    const {chat, listThreads, emit} = await setUp({inbox: [notified('$loud', 7)], receipts: {thread: '$seen', threadAt: 5}, counted, listed: {latest_event: latest('$loud')}, events: () => events}, false)
    const comes = async (event: {event_id: string}) => {
      events = [event, ...events]
      counted.unread++
      emit({type: 'room_list_diff', subscription: 0, diffs: [{op: 'set', index: 0, value: {...summary, latest_event: latest(event.event_id)}}]})
      chat.rooms()
      await settle()
      await recount()
    }
    chat.rooms()
    await vi.waitFor(() => expect(listThreads).toHaveBeenCalledTimes(1))
    for (let i = 0; i < 10; i++) await comes(step(i))
    expect(listThreads).toHaveBeenCalledTimes(1)
    await comes({...said, event_id: '$answer'})
    await vi.waitFor(() => expect(listThreads).toHaveBeenCalledTimes(2))
    chat.dispose()
  })
})

it('marks a thread read up to its last reply, though an earlier one says that it’s from later', async () => {
  const ahead = item('1', {...one, timestamp: 9})
  const {chat, markRead} = await setUp({room: [root, ahead, two], thread: [root, ahead, two]})
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(2))
  await chat.threads.markAllRead(ROOM)
  expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$two', thread_root: ROOT}]])
  await vi.waitFor(() => expect(chat.threads.unread(ROOM), 'nor does it wait for the server').toBe(0))
})

it('marks a thread read up to a reply that the room hasn’t shown, not one from before what was read', async () => {
  const ahead = item('1', {...one, timestamp: 9})
  const {chat, markRead} = await setUp({room: [root, ahead, two], thread: [root, ahead, two], receipts: {thread: '$two', threadAt: 4}, counted: {unread: 1, notifying: 1, highlight: 0}, inbox: [notified('$new', 5)]})
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
  await chat.threads.markAllRead(ROOM)
  expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$new', thread_root: ROOT}]])
})

it('still counts the replies before one that was deleted, though nothing here shows them', async () => {
  const last = (id: string, at: number) => item('0', {...root, thread_summary: {num_replies: 2, latest_event_id: id, latest_timestamp: at, latest_sender: '@b:x'}})
  const given: Given = {room: [aside, two], receipts: {thread: '$mine'}, counted: {unread: 2, notifying: 0, highlight: 0}, roots: [last('$two', 4)]}
  const {chat, emit} = await setUp(given, false)
  await vi.waitFor(() => expect(chat.messages(ROOM)).toHaveLength(1))
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(2))
  given.counted!.unread = 1
  given.roots!.splice(0, 1, last('$one', 2))
  emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'set', index: 1, value: item('2', {event_id: '$two', content: {kind: 'redacted'}})}]})
  chat.messages(ROOM)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
})

it('doesn’t begin to count replies from before this device showed threads apart when what was read turns out to be older', async () => {
  const ahead = item('5', {event_id: '$ahead', timestamp: 5, ...inThread})
  const {chat, emit} = await setUp({room: [one, aside], inbox: [notified('$ahead', 5)]}, false)
  chat.messages(ROOM)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
  await chat.threads.markAllRead(ROOM)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(0))
  emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'push_front', value: ahead}]})
  chat.messages(ROOM)
  await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
  expect(chat.threads.unread(ROOM)).toBe(0)
})

it('shows nothing new any more in a thread whose replies were all deleted before they were seen', async () => {
  const roots = [item('0', {event_id: ROOT, thread_summary: {num_replies: 1, latest_event_id: '$last', latest_timestamp: 8, latest_sender: '@b:x'}})]
  const {chat, listThreads} = await setUp({room: [aside], roots, more: null})
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
  listThreads.mockResolvedValueOnce({roots: [], next_batch: 'more'})
  await chat.threads.list(ROOM)
  expect(chat.threads.unread(ROOM), 'it can be further down').toBe(1)
  roots.length = 0 // as the server does it
  await chat.threads.list(ROOM)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(0))
})

it('counts what others wrote before an answer that an extension sent by itself, in a thread that isn’t loaded', async () => {
  const roots = [item('0', {event_id: ROOT, thread_summary: {num_replies: 3, latest_event_id: '$mine', latest_timestamp: 8, latest_sender: '@me:x'}})]
  const {chat} = await setUp({room: [aside], roots, more: null, receipts: {thread: '$one'}, counted: {unread: 1, notifying: 1, highlight: 0}})
  await vi.waitFor(() => expect(chat.threads.unread(ROOM, ROOT)).toBe(1))
  // Only the engine knows that. One’s own reply is never new.
  const {chat: other} = await setUp({room: [aside], roots, more: null})
  await vi.waitFor(() => expect(other.threads.settled()).toBe(true))
  expect(other.threads.unread(ROOM, ROOT)).toBe(0)
})

it('begins at the first unread message, in the room and in the thread, each by itself', async () => {
  const first = async (given: Given, threadToo = true) => {
    const {chat, only} = await setUp(given)
    return (threadToo ? only : chat).reading.firstUnread(ROOM)
  }
  expect(await first({...both, receipts: {main: '$aside', thread: '$one'}})).toBe('$two')
  expect(await first({...both, receipts: {thread: '$two'}})).toBeNull()
  expect(await first({...both, receipts: {main: '$two'}}), 'a thread never opened begins at what came since').toBe('$two')
  expect(await first({...both, receipts: {main: ROOT}}, false)).toBe('$aside')
  expect(await first({...both, receipts: {main: '$aside'}}, false), 'what’s in the thread is no news in the room').toBeNull()
})

it('goes by what was read here when nothing is known of the message read last', async () => {
  const {chat} = await setUp({...both, receipts: {main: '$gone'}, source: {toJSON: () => { throw new Error('not found') }}})
  await chat.reading.markRead(ROOM)
  expect(await chat.reading.firstUnread(ROOM)).toBeNull()
})

it('goes by what was read here also while nobody says when the message was sent that the server has for the last one', async () => {
  const [start, reply, last] = [root, one, two].map((each, i) => ({...each, timestamp: 5 + i}))
  const {only, emit} = await setUp({room: [start, reply, last], thread: [last], receipts: {thread: ROOT}, source: new Promise(() => {}), page: async () => {
    emit({type: 'timeline_diff', subscription: 2, diffs: [{op: 'push_front', value: reply}, {op: 'push_front', value: start}]})
    return {reached_end: true, added: true}
  }})
  await only.reading.markRead(ROOM)
  expect(await only.reading.firstUnread(ROOM)).toBeNull()
})

it('goes by what was read elsewhere as soon as its message is here, though nobody could say when that was sent', async () => {
  const [n1, n2, n3] = [1, 2, 3].map(i => item(`${i}`, {event_id: `$n${i}`, timestamp: 10 + i}))
  const {chat, emit} = await setUp({room: [n1, n3], receipts: {main: '$n2'}, source: {toJSON: () => { throw new Error('too many requests') }}, page: async () => {
    emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'reset', values: [n1, n2, n3]}]})
    return {reached_end: false, added: true}
  }})
  await chat.reading.markRead(ROOM, chat.messages(ROOM)[0])
  expect(await chat.reading.firstUnread(ROOM)).toBe('$n3')
})

it('opens a thread that is all new at its first reply, without waiting for more', async () => {
  const [start, reply] = [item('0', {...root, timestamp: 5}), item('1', {...one, timestamp: 6})]
  const {only} = await setUp({room: [start, reply], thread: [start, reply]})
  const began = performance.now()
  expect(await only.reading.firstUnread(ROOM), 'what it’s about shows in the room').toBe('$one')
  expect(performance.now() - began, 'a slow start shows the end instead').toBeLessThan(900)
})

it('finds an unread reply that can’t be decrypted yet, though the engine doesn’t say in the room that it’s in the thread', async () => {
  const [start, locked, readable] = [root, item('1', {event_id: '$locked', content: {kind: 'unable_to_decrypt'}}), two].map((each, i) => ({...each, timestamp: 5 + i}))
  const lateLoad = Promise.withResolvers<object>()
  const page = vi.fn(() => new Promise<never>(() => {}))
  const both = await setUp({room: [start, locked, readable], thread: [start, locked, readable]}, false)
  await vi.waitFor(() => expect(both.chat.messages(ROOM)).not.toHaveLength(0))
  expect(await both.only.reading.firstUnread(ROOM)).toBe('$locked')
  const part = await setUp({room: [start, locked, readable], thread: [readable], refresh: () => lateLoad.promise, page})
  const found = vi.fn()
  const looking = part.only.reading.firstUnread(ROOM).then(found)
  await vi.waitFor(() => expect(page, 'it looked, and asks for more').toHaveBeenCalled())
  expect(found).not.toHaveBeenCalled()
  // As the engine does with what it had stored, without a word about it in the answer.
  part.emit({type: 'timeline_diff', subscription: 2, diffs: [{op: 'push_front', value: locked}, {op: 'push_front', value: start}]})
  lateLoad.resolve({added_reply: null, complete: true})
  await looking
  expect(found).toHaveBeenCalledWith('$locked')
})

it('finds an unread reply that the room hasn’t heard of yet', async () => {
  const [start, reply] = [item('0', {...root, timestamp: 5}), item('1', {...one, timestamp: 6})]
  const {chat, only} = await setUp({room: [start], thread: [reply]}, false)
  await vi.waitFor(() => expect(chat.messages(ROOM)).toHaveLength(1))
  expect(await only.reading.firstUnread(ROOM)).toBe('$one')
})

it('doesn’t take a thread for a new one before anything of it has loaded', async () => {
  const [start, reply] = [item('0', {...root, timestamp: 5}), item('1', {...one, timestamp: 6})]
  const {only} = await setUp({room: [start, reply], thread: [start, reply]}, false)
  expect(await only.reading.firstUnread(ROOM)).toBe('$one')
})

it('tells which thread a message is in, loaded or not', async () => {
  const where = async (id: string, content: object) => (await setUp({...both, source: {content}})).chat.threads.of(ROOM, id)
  const relation = {rel_type: 'm.thread', event_id: '$other'}
  expect(await where('$one', {})).toBe(ROOT)
  expect(await where(ROOT, {'m.relates_to': relation})).toBeNull()
  expect(await where('$far', {'m.relates_to': relation})).toBe('$other')
  expect(await where('$far', {'m.relates_to': {...relation, rel_type: 'm.replace'}})).toBeNull()
  expect(await where('$far', {'m.relates_to': {...relation, event_id: 7}})).toBeNull()
  expect(await where('$far', {'m.relates_to': null})).toBeNull()
  const {chat, eventSource} = await setUp({...both})
  eventSource.mockRejectedValue(new Error('no connection'))
  expect(await chat.threads.of(ROOM, '$far'), 'not that it’s in the room').toBeUndefined()
})

it('lists a room’s threads, those too that only the server knows', async () => {
  const about = (over: object) => ({num_replies: 3, latest_event_id: '$last', latest_timestamp: 8, latest_sender: '@b:x', ...over})
  const [far, own, empty] = [item('0', {event_id: '$far', thread_summary: about({})}), item('0', {event_id: '$own', thread_summary: about({latest_event_id: '$mine', latest_sender: '@me:x'})}), item('0', {event_id: '$empty', thread_summary: about({num_replies: 0, latest_event_id: null})})]
  const {chat} = await setUp({...both, roots: [far, own, empty]})
  const page = await chat.threads.list(ROOM)
  expect(page.threads.map(({eventId, thread}) => [eventId, thread?.replies, thread?.lastAt])).toEqual([['$far', 3, 8], ['$own', 3, 8]])
  expect((await page.more!()).more).toBeNull()
  await vi.waitFor(() => expect([chat.threads.unread(ROOM, '$far'), chat.threads.unread(ROOM, '$own')]).toEqual([1, 0]))
})

it('doesn’t find a message that’s in a thread in the room, nor the other way round', async () => {
  const {chat, only} = await setUp(both)
  expect(await only.history.loadBackTo(ROOM, '$one')).toBe(only.messages(ROOM)[1].id)
  await expect(only.history.loadBackTo(ROOM, '$aside')).rejects.toThrow('isn’t there')
  await expect(chat.history.loadBackTo(ROOM, '$one')).rejects.toThrow('isn’t there')
})

it('answers a message where it is', async () => {
  const {chat, only, send} = await setUp(both)
  const answer = async (from: ChatApi, index: number) => {
    await from.sendText(ROOM, {body: 'x', replyTo: from.messages(ROOM)[index]})
    return send.mock.lastCall as unknown
  }
  expect(await answer(only, 1)).toMatchObject([{in_reply_to: '$one', thread_root: ROOT}])
  expect(await answer(chat, 0), 'in the room the first message isn’t in its thread').toMatchObject([{in_reply_to: ROOT, thread_root: null}])
  expect(await answer(only, 0)).toMatchObject([{in_reply_to: ROOT, thread_root: ROOT}])
})

it('keeps a thread up to date apart from its room', async () => {
  const {chat, only, emit} = await setUp(both)
  await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
  const before = chat.messages(ROOM)
  emit({type: 'timeline_diff', subscription: 2, diffs: [{op: 'push_back', value: item('3', {event_id: '$three', ...inThread})}]})
  await vi.waitFor(() => expect(only.messages(ROOM)).toHaveLength(4))
  expect(chat.messages(ROOM)).toBe(before)
})

it('shows what someone sends at once, though the room has just told of it', async () => {
  vi.useFakeTimers({toFake: ['Date', 'setTimeout', 'clearTimeout']})
  onTestFinished(() => void vi.useRealTimers())
  const {chat, only, emit} = await setUp(both)
  await vi.advanceTimersByTimeAsync(250) // so that nothing before this is still being told
  const seen: (string | undefined)[] = []
  chat.subscribe(() => seen.push(only.messages(ROOM).at(-1)?.status))
  const echo = item('4', {event_id: null, ...mine, ...inThread, send_state: {status: 'sending', progress: null}})
  emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'push_back', value: echo}]})
  await vi.waitFor(() => expect(seen).toHaveLength(1))
  emit({type: 'timeline_diff', subscription: 2, diffs: [{op: 'push_back', value: echo}]})
  await vi.advanceTimersByTimeAsync(20)
  expect(seen).toEqual(['sent', 'sending'])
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

it('doesn’t tell the server that a message was read in a thread nobody has begun', async () => {
  const {only, markRead} = await setUp({room: [aside], thread: [root]})
  await only.reading.markRead(ROOM)
  expect(markRead).not.toHaveBeenCalled()
})

describe('a message that can’t be decrypted', () => {
  const locked = item('8', {event_id: '$locked', timestamp: 5, content: {kind: 'unable_to_decrypt'}})
  const inIt = {content: {algorithm: 'm.megolm.v1.aes-sha2', 'm.relates_to': {rel_type: 'm.thread', event_id: ROOT}}}
  const inNone = {content: {algorithm: 'm.megolm.v1.aes-sha2'}}
  const ids = (chat: ChatApi) => chat.messages(ROOM).map(({eventId}) => eventId)

  it.each(['the end', 'a message'])('is in its thread, and new there, once the room was read up to %s', async upTo => {
    const {promise: source, resolve: answer} = Promise.withResolvers<object>()
    const {chat, only, markRead, emit, eventSource} = await setUp({room: [root, aside, locked], thread: [root, locked], source})
    expect([ids(only), eventSource.mock.calls.length], 'which takes no asking').toEqual([[ROOT, '$locked'], 0])
    const reading = chat.reading.markRead(ROOM, upTo === 'a message' ? chat.messages(ROOM)[2] : undefined)
    await new Promise(resolve => setTimeout(resolve))
    expect(markRead).not.toHaveBeenCalled()
    answer(inIt)
    await reading
    expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$aside', fully_read: true}]])
    await vi.waitFor(() => expect(ids(chat)).toEqual([ROOT, '$aside']))
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
    emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'set', index: 2, value: {...locked, read_by: []}}]})
    expect(ids(chat), 'still').toEqual([ROOT, '$aside'])
    await chat.reading.markRead(ROOM)
    await only.reading.markRead(ROOM)
    expect(markRead).toHaveBeenLastCalledWith({room_id: ROOM, event_id: '$locked', thread_root: ROOT})
    expect(eventSource).toHaveBeenCalledOnce()
  })

  it('is asked about anew when a request hangs for good', async () => {
    vi.useFakeTimers({shouldAdvanceTime: true})
    onTestFinished(() => void vi.useRealTimers())
    const {chat, markRead, eventSource} = await setUp({room: [root, aside, locked], source: inIt})
    eventSource.mockReturnValueOnce(new Promise(() => {}))
    const reading = expect(chat.reading.markRead(ROOM)).rejects.toThrow('in time')
    await vi.advanceTimersByTimeAsync(3000)
    await reading
    await chat.reading.markRead(ROOM)
    expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$aside', fully_read: true}]])
  })

  it('isn’t where reading begins in the room, but leads to its thread', async () => {
    const after = item('10', {event_id: '$after', timestamp: 6})
    const {chat} = await setUp({room: [root, aside, locked, after], source: inIt, receipts: {main: '$aside'}})
    expect(await chat.threads.of(ROOM, '$locked')).toBe(ROOT)
    expect(await chat.reading.firstUnread(ROOM)).toBe('$after')
  })

  it('doesn’t hide where reading begins when the list starts over while it’s asked about', async () => {
    const {promise: source, resolve: answer} = Promise.withResolvers<object>()
    const {chat, emit} = await setUp({room: [root, aside, locked], source, receipts: {main: '$aside'}})
    const first = chat.reading.firstUnread(ROOM)
    await new Promise(resolve => setTimeout(resolve))
    const after = item('10', {event_id: '$after', timestamp: 6})
    emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'reset', values: [locked, after]}]})
    answer(inIt)
    await new Promise(resolve => setTimeout(resolve))
    emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'push_front', value: aside}]})
    expect(await first).toBe('$after')
  })

  it('doesn’t keep from saying where reading begins when the list starts over without the message read last', async () => {
    const {promise: source, resolve: answer} = Promise.withResolvers<object>()
    const {chat, emit} = await setUp({room: [root, aside, locked], source, receipts: {main: '$aside'}})
    const first = chat.reading.firstUnread(ROOM)
    await new Promise(resolve => setTimeout(resolve))
    emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'reset', values: [item('10', {event_id: '$after', timestamp: 6})]}]})
    answer(inIt)
    expect(await first).toBe('$after')
  })

  it('is in the room, and read there, if it’s in no thread or nobody can say', async () => {
    const namingNothing = {content: {'m.relates_to': {rel_type: 'm.thread', event_id: ''}}}
    for (const [source, fails] of [[inNone], [namingNothing], [inIt, true]] as const) {
      const {chat, markRead, eventSource} = await setUp({room: [root, locked], source, receipts: {main: ROOT}})
      if (fails) eventSource.mockRejectedValue(new Error('not found'))
      expect(await chat.reading.firstUnread(ROOM)).toBe('$locked')
      await chat.reading.markRead(ROOM)
      expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$locked', fully_read: true}]])
      expect(eventSource, 'again only without an answer').toHaveBeenCalledTimes(fails ? 2 : 1)
      expect(ids(chat)).toEqual([ROOT, '$locked'])
    }
  })

  it('isn’t read by reading the room when its key comes before an answer', async () => {
    const {promise: source, reject} = Promise.withResolvers<object>()
    const {chat, markRead, emit} = await setUp({room: [root, aside, locked], source})
    const reading = chat.reading.markRead(ROOM)
    await new Promise(resolve => setTimeout(resolve))
    emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'set', index: 2, value: item('8', {event_id: '$locked', timestamp: 5, ...inThread})}]})
    reject(new Error('not found'))
    await reading
    expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$aside', fully_read: true}]])
  })

  it('asks once about each of many, however often the room is read meanwhile', async () => {
    const many = Array.from({length: 10}, (_, i) => item(`l${i}`, {timestamp: 10 + i, content: {kind: 'unable_to_decrypt'}}))
    const {chat, markRead, eventSource} = await setUp({room: [root, aside, ...many], source: inIt})
    await Promise.all(many.map(() => chat.reading.markRead(ROOM)))
    expect(eventSource).toHaveBeenCalledTimes(many.length)
    expect(new Set(markRead.mock.calls.map(call => JSON.stringify(call)))).toEqual(new Set([JSON.stringify([{room_id: ROOM, event_id: '$aside', fully_read: true}])]))
  })

  it.each([['rate_limited', null], ['unavailable', null], ['denied', 403], ['not_found', 404]] as const)('isn’t taken for read when there’s no answer for now (%s), and is asked about again', async (code, status) => {
    const {chat, markRead, eventSource} = await setUp({room: [root, aside, locked], source: inIt, receipts: {main: '$aside'}})
    eventSource.mockRejectedValue(status ? refusal(status, null) : new EngineError('timeline.event_source', JSON.stringify({code})))
    await expect(chat.reading.markRead(ROOM)).rejects.toThrow(EngineError)
    expect(markRead).not.toHaveBeenCalled()
    expect(await chat.reading.firstUnread(ROOM)).toBe('$locked')
    eventSource.mockResolvedValue({source: JSON.stringify(inIt), encrypted: true, encryption: null})
    await chat.reading.markRead(ROOM)
    expect(markRead).toHaveBeenCalledExactlyOnceWith({room_id: ROOM, event_id: '$aside', fully_read: true})
  })

  it('is marked in its thread when all of the room is marked as read, because until then it showed in the room', async () => {
    const {chat, markRead, listThreads} = await setUp({room: [root, aside, locked], source: inIt})
    await vi.waitFor(() => expect(listThreads).toHaveBeenCalled())
    const press = () => Promise.all([chat.reading.markRead(ROOM), chat.threads.markAllRead(ROOM)])
    await press()
    expect(markRead.mock.calls).toEqual(expect.arrayContaining([[{room_id: ROOM, event_id: '$locked', thread_root: ROOT}], [{room_id: ROOM, event_id: '$aside', fully_read: true}]]))
    chat.messages(ROOM)
    await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
    expect(chat.threads.unread(ROOM)).toBe(0)
  })

  it('isn’t marked when another reply before it wasn’t counted yet, also further up', async () => {
    const after = item('3', {event_id: '$three', timestamp: 5, ...inThread})
    const {chat, markRead, emit} = await setUp({room: [root, two], thread: [root, two], source: inIt})
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
    emit({type: 'timeline_diff', subscription: 1, diffs: [after, aside, locked].map(value => ({op: 'push_back', value}))})
    chat.messages(ROOM)
    await chat.threads.markAllRead(ROOM)
    expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$two', thread_root: ROOT}]])
  })

  it('isn’t marked before anything was counted, because others may be new that nobody was told of', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const {chat, markRead} = await setUp({room: [root, two, locked], thread: [root, two], counting: () => { throw new Error('busy') }, source: inIt})
    await chat.threads.markAllRead(ROOM)
    expect(markRead).not.toHaveBeenCalled()
  })

  it('isn’t marked in place of a later one', async () => {
    const {chat, markRead} = await setUp({room: [root, locked, two], thread: [root, two], source: inIt})
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
    await chat.threads.markAllRead(ROOM)
    expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$two', thread_root: ROOT}]])
  })

  it('isn’t marked when counting failed, though something is known to be new', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const {chat, markRead, listThreads} = await setUp({room: [root, aside, locked], inbox: [notified('$two', 4)], counting: () => { throw new Error('busy') }, source: inIt})
    await vi.waitFor(() => expect(listThreads).toHaveBeenCalled())
    await chat.threads.markAllRead(ROOM)
    expect(markRead).not.toHaveBeenCalled()
  })

  it('is marked after one that was counted and then your own', async () => {
    const yours = item('4', {event_id: '$yours', timestamp: 5, is_own: true, sender: '@me:x', ...inThread})
    const {chat, markRead} = await setUp({room: [root, two, yours, locked], thread: [root, two, yours], source: inIt})
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
    await chat.threads.markAllRead(ROOM)
    expect(markRead).toHaveBeenLastCalledWith({room_id: ROOM, event_id: '$locked', thread_root: ROOT})
  })

  it('is marked after others that were read before, and after your own', async () => {
    const yours = item('4', {event_id: '$yours', timestamp: 5, is_own: true, sender: '@me:x', ...inThread})
    const {chat, markRead} = await setUp({room: [root, two, yours, locked], thread: [root, two, yours], receipts: {thread: '$two', threadAt: 4}, source: inIt})
    await vi.waitFor(() => expect(chat.threads.settled()).toBe(true))
    await chat.threads.markAllRead(ROOM)
    expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$locked', thread_root: ROOT}]])
  })

  it('doesn’t hold up what was counted while nobody says where it belongs', async () => {
    const {chat, markRead} = await setUp({room: [root, two, locked], thread: [root, two], source: new Promise<object>(() => {})})
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
    chat.threads.markAllRead(ROOM).catch(() => {})
    await vi.waitFor(() => expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$two', thread_root: ROOT}]]))
  })

  it('isn’t marked any more once somebody has read further in its thread', async () => {
    const source = Promise.withResolvers<object>()
    const later = item('9', {event_id: '$further', timestamp: 7, ...inThread})
    const {chat, only, markRead, emit} = await setUp({room: [root, two, locked], thread: [root, two], source: source.promise})
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
    const marking = chat.threads.markAllRead(ROOM)
    for (const subscription of [1, 2]) emit({type: 'timeline_diff', subscription, diffs: [{op: 'push_back', value: later}]})
    only.messages(ROOM)
    await only.reading.markRead(ROOM)
    source.resolve(inIt)
    await marking
    expect((markRead.mock.calls as unknown as [{event_id: string}][]).map(([{event_id}]) => event_id)).toEqual(['$further'])
  })

  it.each([
    ['nothing before it in its thread is here, as after a gap', {room: [aside, locked]}],
    ['what was counted isn’t here', {room: [aside, locked], inbox: [notified('$elsewhere', 9)]}],
    ['only what was counted isn’t here', {room: [root, aside, locked], inbox: [notified('$elsewhere', 9)]}],
  ])('isn’t marked when %s, because others may be missing in between', async (_, given: Given) => {
    const {chat, markRead, listThreads} = await setUp({...given, source: inIt})
    await vi.waitFor(() => expect(listThreads).toHaveBeenCalled())
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(given.inbox ? 1 : 0))
    await chat.threads.markAllRead(ROOM)
    expect(markRead.mock.calls).toEqual(given.inbox ? [[{room_id: ROOM, event_id: '$elsewhere', thread_root: ROOT}]] : [])
  })

  it.each([['ever', refusal(403)], ['for now', new EngineError('timeline.event_source', '{"code":"unavailable"}')]])('leaves the others to be marked when nobody can say %s which thread it’s in', async (_, error) => {
    const {chat, markRead} = await setUp({room: [root, two, locked], thread: [root, two], source: {toJSON: () => { throw error }}})
    await vi.waitFor(() => expect(chat.threads.unread(ROOM)).toBe(1))
    await chat.threads.markAllRead(ROOM)
    expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$two', thread_root: ROOT}]])
  })

  it('doesn’t take back what was read while it was asked about', async () => {
    const {promise: source, resolve: answer} = Promise.withResolvers<object>()
    const {chat, markRead, emit} = await setUp({room: [root, locked], source})
    const reading = chat.reading.markRead(ROOM)
    await new Promise(resolve => setTimeout(resolve))
    emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'push_back', value: item('10', {event_id: '$later', timestamp: 6})}]})
    await chat.reading.markRead(ROOM)
    answer(inNone)
    await reading
    expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$later', fully_read: true}]])
  })

  it('isn’t taken for read when nobody answers in time, and the answer counts once it comes', async () => {
    vi.useFakeTimers({shouldAdvanceTime: true})
    onTestFinished(() => void vi.useRealTimers())
    const {promise: source, resolve: answer} = Promise.withResolvers<object>()
    const {chat, markRead, eventSource} = await setUp({room: [root, aside, locked], source})
    const reading = expect(chat.reading.markRead(ROOM)).rejects.toThrow('in time')
    await vi.advanceTimersByTimeAsync(3000)
    await reading
    expect(markRead).not.toHaveBeenCalled()
    answer(inIt)
    await vi.advanceTimersByTimeAsync(0)
    await chat.reading.markRead(ROOM)
    expect(markRead.mock.calls).toEqual([[{room_id: ROOM, event_id: '$aside', fully_read: true}]])
    expect(eventSource).toHaveBeenCalledOnce()
  })
})

it('doesn’t take the first reply that’s here for the first unread one while the room knows of older ones', async () => {
  const never = () => new Promise<never>(() => {})
  const page = vi.fn(never)
  const [start, first, second] = [root, one, two].map((each, i) => ({...each, timestamp: 5 + i}))
  const {only, emit} = await setUp({room: [start, first, second], thread: [second], refresh: never, page})
  const found = vi.fn()
  const looking = only.reading.firstUnread(ROOM).then(found)
  await vi.waitFor(() => expect(page, 'it looked, and asks for more').toHaveBeenCalled())
  expect(found).not.toHaveBeenCalled()
  emit({type: 'timeline_diff', subscription: 2, diffs: [{op: 'push_front', value: first}]})
  await looking
  expect(found).toHaveBeenCalledWith('$one')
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


it('keeps what isn’t sent in a thread apart from what isn’t sent in its room', async () => {
  const {chat, only} = await setUp(both)
  chat.drafts.save('caption', ROOM, 'room')
  only.drafts.save('caption', ROOM, 'thread')
  expect(only.drafts.saved('caption')).toEqual(new Map([[ROOM, 'thread']]))
  expect(chat.threads.in(ROOM, '$other').drafts.saved('caption')).toEqual(new Map())
  const held = vi.spyOn(chat.drafts.files, 'hold').mockImplementation(() => {})
  only.drafts.files.hold('files', ROOM, 1)
  expect(held).toHaveBeenCalledExactlyOnceWith('files', `${ROOM} ${ROOT}`, 1)
  only.drafts.save('caption', ROOM, null)
  expect(chat.drafts.saved('caption')).toEqual(new Map([[ROOM, 'room']]))
})

it('asks for missing replies again after a gap in syncing, and once it’s back online', async () => {
  vi.useFakeTimers({toFake: ['Date', 'setTimeout', 'clearTimeout']})
  onTestFinished(() => void vi.useRealTimers())
  const {refreshThread, emit} = await setUp(both)
  await vi.waitFor(() => expect(refreshThread).toHaveBeenCalledTimes(1))
  emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'clear'}, {op: 'append', values: [aside]}]})
  await vi.waitFor(() => expect(refreshThread).toHaveBeenCalledTimes(2))
  for (const state of ['live', 'syncing', 'offline', 'syncing', 'live', 'live']) emit({type: 'sync_status', state})
  await vi.waitFor(() => expect(refreshThread).toHaveBeenCalledTimes(3))
  await vi.advanceTimersByTimeAsync(1000)
  expect(refreshThread).toHaveBeenCalledTimes(3)
})

it('waits with what counts as read until a thread has every reply, and says whether any was missing', async () => {
  const answers = [new Error('no connection'), {added_reply: '$two', complete: true}]
  const {only, emit, answerAboutRooms} = await setUp({...both, refresh: async () => {
    const answer = answers.shift() ?? {added_reply: null, complete: true}
    if (answer instanceof Error) throw answer
    return answer
  }})
  await vi.waitFor(() => expect(answers).toHaveLength(1))
  expect(only.history.isBehind(ROOM)).toBe(true)
  const missed = only.reading.missed(ROOM)
  for (const state of ['offline', 'live']) emit({type: 'sync_status', state})
  answerAboutRooms(true)
  expect(await missed).toBe(true)
  expect(only.history.isBehind(ROOM)).toBe(false)
})

it('finds a message that a sync left out, however long the server takes', async () => {
  vi.useFakeTimers({toFake: ['Date', 'setTimeout', 'clearTimeout']})
  onTestFinished(() => void vi.useRealTimers())
  const late = item('3', {event_id: '$late', timestamp: 5, ...inThread})
  const answer = Promise.withResolvers<object>()
  const {only, emit} = await setUp({...both, refresh: () => answer.promise})
  const found = only.history.loadBackTo(ROOM, '$late')
  await vi.advanceTimersByTimeAsync(20_000) // longer than anything else is waited for
  answer.resolve({added_reply: '$late', complete: true})
  emit({type: 'timeline_diff', subscription: 2, diffs: [{op: 'push_back', value: late}]})
  expect(await found).toBe(`${ROOT} 3`)
})

it('says that more was read, in the room and in each thread by itself', async () => {
  const receipts: Given['receipts'] = {main: '$aside'}
  const {chat, only} = await setUp({...both, receipts})
  const positions = async () => [await chat.reading.position(ROOM), await only.reading.position(ROOM)]
  const [inRoom, inIt] = await positions()
  expect(await positions(), 'the same as long as nothing was').toEqual([inRoom, inIt])
  receipts.thread = '$one'
  const later = await positions()
  expect([later[0] === inRoom, later[1] === inIt]).toEqual([true, false])
  receipts.main = '$two'
  expect((await positions())[0]).not.toBe(inRoom)
})

it('ends the list of threads when the server says to go on from the same place', async () => {
  const {chat, listThreads} = await setUp({}, false)
  listThreads.mockImplementation(async () => ({roots: [], next_batch: 'same'}))
  const next = await (await chat.threads.list(ROOM)).more!()
  expect(next.more).toBeNull()
})
