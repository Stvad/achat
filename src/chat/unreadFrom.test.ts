import {expect, it, vi} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Message} from './api'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {createReading} from './reading'
import type {Timeline} from './timeline'
import {markUnreadFrom} from './unreadFrom'

const [ROOM, ME] = ['!r:x', '@me:x']
const said = (name: string, at: number, over: object = {}) => item(name, {timestamp: at, ...over})
const all = [said('one', 1), said('two', 2), said('mine', 3, {is_own: true, sender: ME}), said('reply', 4, {thread_root: '$one'}), said('four', 5), said('five', 6)]

/** `marked` is what the account has for the room. `loaded` is how many of the newest messages are there at first. */
const setUp = ({marked = null, stored = all, loaded = stored.length, receipt = '$five'}: {marked?: unknown; stored?: TimelineItemView[]; loaded?: number; receipt?: string} = {}) => {
  let content = marked
  const room: Pick<Timeline, 'opened' | 'items' | 'reachedStart' | 'isBehind' | 'loadOlder' | 'changesWithin' | 'threadOf'> = {
    opened: Promise.resolve(), items: stored.slice(stored.length - loaded), reachedStart: loaded === stored.length, isBehind: false, threadOf: async ({thread_root}: TimelineItemView) => thread_root,
    loadOlder: async () => { Object.assign(room, {items: stored, reachedStart: true}) }, changesWithin: async () => false,
  }
  const setAccountData = vi.fn(async (asked: {content: unknown}) => { content = asked.content; return null })
  const markRead = vi.fn(async () => null)
  const {engine} = fakeEngine({
    account: {setReadReceipts: async () => null},
    room_state: {setAccountData, accountData: async () => content},
    timeline: {markRead, unreadDiagnostics: async () => ({main: {receipt_event_id: receipt}, threads: [{root_event_id: '$one', receipt_event_id: '$reply'}]})},
  })
  const timeline = () => room as unknown as Timeline
  const inside = (threadId: string | null) => createReading({engine, changed: async () => {}, onDispose: () => {}} as unknown as ChatCore, timeline, timeline,
    {threadsSince: async () => ({at: 0, isGuess: false}), onThreadRead: () => {}, isBefore: () => false, missedIn: () => null}).inside(() => threadId)
  return {engine, reading: inside(null), inThread: inside('$one'), setAccountData, markRead, room}
}

it('begins at the message somebody marked as unread, also at their own', async () => {
  const {engine, reading} = setUp()
  expect(await reading.firstUnread(ROOM)).toBeNull()
  const before = await reading.position(ROOM)
  await markUnreadFrom(engine, ROOM, '$two')
  expect(await reading.position(ROOM), 'which is another place').not.toBe(before)
  expect(await reading.firstUnread(ROOM)).toBe('$two')
  await markUnreadFrom(engine, ROOM, '$mine')
  expect(await reading.firstUnread(ROOM)).toBe('$mine')
})

it('is a mark that other apps know, and lasts only until one of them takes it away', async () => {
  const {engine, setAccountData} = setUp()
  await markUnreadFrom(engine, ROOM, '$two')
  expect(setAccountData).toHaveBeenCalledWith({room_id: ROOM, event_type: 'm.marked_unread', content: {unread: true, 'dev.achat.from': '$two'}})
  for (const marked of [{unread: false, 'dev.achat.from': '$two'}, {unread: true}, {unread: true, 'dev.achat.from': 5}, 'odd', null]) expect(await setUp({marked}).reading.firstUnread(ROOM)).toBeNull()
})

const from = (id: string) => ({unread: true, 'dev.achat.from': id})
it('loads back to it', async () => {
  const {reading, room} = setUp({marked: from('$two'), loaded: 2})
  expect(await reading.firstUnread(ROOM)).toBe('$two')
  expect(room.items).toHaveLength(all.length)
})

it('goes on with the next one if it was deleted since, and never into a thread', async () => {
  const deleted = said('two', 2, {content: {kind: 'redacted'}})
  expect(await setUp({marked: from('$two'), stored: [all[0], deleted, ...all.slice(3)]}).reading.firstUnread(ROOM)).toBe('$four')
  expect(await setUp({marked: from('$two')}).inThread.firstUnread(ROOM)).toBeNull()
})

it('goes by what was read last if the message can’t be found', async () => {
  expect(await setUp({marked: from('$gone'), receipt: '$four'}).reading.firstUnread(ROOM)).toBe('$five')
})

it('begins further up if something there was never read', async () => {
  expect(await setUp({marked: from('$five'), receipt: '$one'}).reading.firstUnread(ROOM)).toBe('$two')
  expect(await setUp({marked: from('$two'), receipt: '$four'}).reading.firstUnread(ROOM)).toBe('$two')
})

it('counts what’s read below the mark, also where more was read here before, or the mark would stay', async () => {
  const upTo = (eventId: string) => ({eventId}) as Message
  const {engine, reading, markRead} = setUp()
  await reading.markRead(ROOM, upTo('$four'))
  await reading.markRead(ROOM, upTo('$two'))
  expect(markRead).toHaveBeenCalledTimes(1)
  await markUnreadFrom(engine, ROOM, '$two')
  await reading.markRead(ROOM, upTo('$two'))
  expect(markRead).toHaveBeenLastCalledWith({room_id: ROOM, event_id: '$two', fully_read: true})
})
