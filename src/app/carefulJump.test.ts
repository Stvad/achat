import {expect, it} from 'vitest'
import {standIn} from '@/chat/chat.testing'
import {hasUnreadBefore} from './carefulJump'

const ROOM = '!r:x'
/** What's loaded of a place, and the first message there that's unread. */
interface Place { loaded: string[]; unread: string | null }
const chatWith = (room: Place, thread: Place = {loaded: [], unread: null}) => {
  const view = ({loaded, unread}: Place) => ({messages: () => loaded.map(eventId => ({eventId})), reading: {firstUnread: async () => unread}})
  return standIn({...view(room), threads: {of: async (_: string, id: string) => (thread.loaded.includes(id) ? '$root' : null), in: () => standIn(view(thread))}})
}
const loaded = ['$1', '$2', '$3', '$4']

it.each<[string, Place, string, boolean]>([
  ['nothing is unread', {loaded, unread: null}, '$4', false],
  ['it’s the first unread one', {loaded, unread: '$3'}, '$3', false],
  ['it comes before that', {loaded, unread: '$3'}, '$2', false],
  ['it comes after that', {loaded, unread: '$3'}, '$4', true],
  ['it’s so old that it isn’t loaded', {loaded, unread: '$3'}, '$old', false],
  ['neither is loaded', {loaded, unread: '$0'}, '$old', true],
])('knows whether something before it is unread when %s', async (_, room, id, expected) => {
  expect(await hasUnreadBefore(chatWith(room), ROOM, id)).toBe(expected)
})

it('goes by the thread for what’s in one', async () => {
  const [read, unread] = [{loaded, unread: null}, {loaded, unread: '$1'}]
  const inThread = (place: Place) => ({...place, loaded: ['$t1', '$t2'], unread: place.unread && '$t1'})
  expect(await hasUnreadBefore(chatWith(unread, inThread(read)), ROOM, '$t2')).toBe(false)
  expect(await hasUnreadBefore(chatWith(read, inThread(unread)), ROOM, '$t2')).toBe(true)
})
