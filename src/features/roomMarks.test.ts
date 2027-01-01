import {afterEach, expect, it, vi} from 'vitest'
import {answer, answering, asked} from '@/app/ask.testing'
import {arrangeRooms} from '@/app/arrangeRooms'
import {actionsFacet, roomFiltersFacet} from '@/app/extensionPoints'
import type {RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {roomMarksFeature} from './roomMarks'

const runtime = resolveFacetRuntimeSync(roomMarksFeature)
const [kinds] = runtime.read(roomFiltersFacet)
const unread = kinds.choices(standIn()).find(({id}) => id === 'unread')!
const room = (name: string, over: Partial<RoomSummary> = {}) =>
  ({id: name, name, unread: 0, markedUnread: false, quietNews: false, invited: false, favourite: false, lowPriority: false, notify: 'all', lastActivity: 1, ...over}) as RoomSummary

it('shows what is new without notifying under Unread, after what notifies, and nothing from a group that is off', () => {
  const rooms = [
    room('Read'), room('Told', {unread: 2, quietNews: true}), room('Marked', {markedUnread: true}), room('Invited', {invited: true, quietNews: true}),
    room('On mentions', {notify: 'mentions', quietNews: true, lastActivity: 9}), room('Mentioned', {notify: 'mentions', unread: 1, quietNews: true}),
    room('A program said something', {quietNews: true, lastActivity: 8}), room('On mentions, read', {notify: 'mentions'}), room('Off', {notify: 'none', quietNews: true}),
  ]
  const {main} = arrangeRooms(rooms.filter(unread.matches), '', unread.isLast)
  expect(main.map(({name}) => name)).toEqual(['Invited', 'Told', 'Marked', 'Mentioned', 'On mentions', 'A program said something'])
})

afterEach(() => vi.unstubAllGlobals())
/** What an action here has marked: rooms, threads of rooms, and as unread. */
const run = async (id: string, given: {room?: RoomSummary; rooms?: RoomSummary[]}) => {
  const action = runtime.read(actionsFacet).find(one => one.id === id)!
  const [markRead, markAllRead, markUnread] = [vi.fn(async () => {}), vi.fn(async () => {}), vi.fn(async () => {})]
  const chat = standIn({rooms: () => given.rooms?.slice() ?? [], room: id => given.rooms?.find(each => each.id === id) ?? null, reading: {markRead}, threads: {markAllRead}, marks: {unread: markUnread}})
  await action.run({...given, chat} as never)
  return {label: typeof action.label === 'function' ? action.label(given as never) : action.label, marked: [markRead, markAllRead, markUnread].map(({mock}) => mock.calls.flat())}
}

it.each([
  ['something new', {unread: 1}, 'Mark as read', [['Boat'], ['Boat'], []]],
  ['something new that doesn’t notify, as in a thread', {quietNews: true}, 'Mark as read', [['Boat'], ['Boat'], []]],
  ['a mark', {markedUnread: true}, 'Mark as read', [['Boat'], ['Boat'], []]],
  ['nothing new', {}, 'Mark as unread', [[], [], ['Boat']]],
])('a conversation with %s can be marked, with its threads', async (_, over, label, marked) => {
  expect(await run('unread', {room: room('Boat', over)})).toEqual({label, marked})
})

it.each([[true, ['Boat', 'Cabin']], [false, []]])('marks all that have something new as read, with their threads, once that’s confirmed (%s)', async (isSure, names) => {
  const rooms = [room('Boat', {unread: 1}), room('Read'), room('Cabin', {quietNews: true}), room('Invited', {invited: true, unread: 1})]
  const {question, result: {marked}} = await answering(isSure ? 'Mark as read' : 'Cancel', () => run('mark-all-read', {rooms}))
  expect([question, marked]).toEqual(['Mark 2 conversations as read?', [names, names, []]])
})

it('leaves unread what came while that was asked', async () => {
  const rooms = [room('Boat', {unread: 1}), room('Cabin', {unread: 1}), room('Den', {quietNews: true, lastActivity: 1})]
  const running = run('mark-all-read', {rooms})
  await vi.waitFor(() => expect(asked()).toBe('Mark 3 conversations as read?'))
  rooms[0] = room('Boat', {unread: 2})
  rooms[2] = room('Den', {quietNews: true, lastActivity: 2})
  await answer('Mark as read')
  expect((await running).marked).toEqual([['Cabin'], ['Cabin'], []])
  const alone = [room('Boat', {unread: 1})]
  const other = run('mark-all-read', {rooms: alone})
  await vi.waitFor(() => expect(asked()).toBe('Mark “Boat” as read?'))
  alone[0] = room('Boat', {unread: 2})
  await Promise.all([expect(other).rejects.toThrow('it stays unread'), answer('Mark as read')])
})
