import type {ChatApi, RoomSummary} from '@/chat/api'
import type {KnownCounts} from './messagePush'

/** Per room, and more than arrive before their pushes do. */
const REMEMBERED = 20

/** What to keep of a room for the numbers in notifications. It remembers what it has heard of, because of several that arrive
 *  together the room only has the last. */
export const createCounts = () => {
  const heard = new Map<string, readonly string[]>()
  return ({id, unread, unreadInRoom, lastEventId}: Pick<RoomSummary, 'id' | 'unread' | 'unreadInRoom' | 'lastEventId'>, news: ReturnType<ChatApi['threads']['news']>): KnownCounts => {
    const now = [...(lastEventId === null ? [] : [lastEventId]), ...news.map(({eventId}) => eventId)]
    const all = [...(heard.get(id) ?? []).filter(eventId => !now.includes(eventId)), ...now].slice(-REMEMBERED)
    heard.set(id, all)
    return {all: unread, room: unreadInRoom, threads: Object.fromEntries(news.map(({threadId, notifying}) => [threadId, notifying])), heard: all}
  }
}
