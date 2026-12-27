import type {ChatApi, RoomSummary} from '@/chat/api'
import type {KnownCount, KnownCounts} from './messagePush'

/** Per place, and more than arrive before their pushes do. */
const REMEMBERED = 10

/** What to keep of a room for the numbers in notifications. It remembers what it has heard of, because of several that arrive
 *  together the room only has the last. */
export const createCounts = () => {
  const heard = new Map<string, readonly string[]>()
  const count = (place: string, left: number, newest: readonly (string | null)[]): KnownCount => {
    const now = newest.filter(eventId => eventId !== null)
    const all = [...(heard.get(place) ?? []).filter(eventId => !now.includes(eventId)), ...now].slice(-REMEMBERED)
    heard.set(place, all)
    return {left, heard: all}
  }
  return ({id, unread, unreadInRoom, lastEventId}: Pick<RoomSummary, 'id' | 'unread' | 'unreadInRoom' | 'lastEventId'>, news: ReturnType<ChatApi['threads']['news']>): KnownCounts => ({
    all: count(id, unread, [...news.toSorted((a, b) => a.at - b.at).map(({eventId}) => eventId), lastEventId]),
    // That can also be a reply in a thread, which its thread may not count yet. No notification about the room has it.
    room: count(`${id} room`, unreadInRoom, [lastEventId]),
    threads: Object.fromEntries(news.map(({threadId, eventId, notifying}) => [threadId, count(`${id} ${threadId}`, notifying, [eventId])])),
  })
}
