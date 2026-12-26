import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, Message, Sharing} from './api'
import {eventIdOf, type ChatCore} from './core'
import {loadBackTo} from './history'
import {isMessage} from './message'
import {placeOf, type Timeline} from './timeline'

const SHARING_KEY = 'achat.sharing'
const DEFAULT_SHARING: Sharing = {reading: true, typing: true}
const NOTHING_SHARED: Sharing = {reading: false, typing: false}

const readSharing = (): Sharing => {
  try {
    const saved = JSON.parse(localStorage.getItem(SHARING_KEY) ?? '{}') as Partial<Sharing>
    return {reading: saved.reading ?? DEFAULT_SHARING.reading, typing: saved.typing ?? DEFAULT_SHARING.typing}
  } catch {
    // There may have been a choice to share nothing.
    return NOTHING_SHARED
  }
}

/** The last thing someone has read. */
export interface ReadUpTo {
  eventId: string
  /** When it was sent, or null until that's known. */
  at: number | null
}

/**
 * The first of others' messages after what was read last. `known` is false when what's loaded
 * doesn't go back far enough to tell.
 *
 * What was read last can be something that isn't shown, such as a reaction, so the time decides
 * when it isn't in the list.
 */
export const firstUnread = (items: readonly TimelineItemView[], {eventId, at}: ReadUpTo): {known: boolean; item?: TimelineItemView} => {
  const index = items.findIndex(item => item.event_id === eventId)
  const events = items.filter(item => item.event_id !== null)
  if (index < 0 && (at === null || !events.length || events[0].timestamp > at)) return {known: false}
  return {known: true, item: (index < 0 ? events.filter(item => item.timestamp > at!) : items.slice(index + 1)).find(item => !item.is_own && isMessage(item))}
}

/** For each of your messages, who has read it but none of your later ones. Leaves out those who
 *  have written since, because that says it already. */
export const seenBy = (items: readonly TimelineItemView[]): Map<string, string[]> => {
  const seen = new Map<string, string[]>()
  const [arrived, done] = [new Set<string>(), new Set<string>()]
  for (const item of items.toReversed()) {
    item.read_by.forEach(reader => arrived.add(reader))
    if (!isMessage(item)) continue
    if (!item.is_own) done.add(item.sender!)
    else if (item.event_id) {
      const readers = [...arrived].filter(reader => reader !== item.sender && !done.has(reader))
      if (readers.length) seen.set(item.event_id, readers)
      readers.forEach(reader => done.add(reader))
    }
  }
  return seen
}

/** `ifOpen` gives a timeline without loading it, for marking rooms read that nobody looks at. */
export const createReading = (core: ChatCore, timelineOf: (roomId: string, threadId: string | null) => Timeline, ifOpen: (roomId: string, threadId: string | null) => Timeline | undefined) => {
  const {timeline, messages, account} = core.engine.rpc
  let sharing = readSharing()
  const typing = new Map<string, readonly string[]>()
  // The engine keeps receipts to yourself until told otherwise, so nothing leaks if this fails.
  const tellEngine = () => account.setReadReceipts({public: sharing.reading})
  let told = tellEngine()
  told.catch(() => {})

  const stopListening = core.engine.onEvent(event => {
    if (event.type !== 'typing') return
    typing.set(event.room_id, event.user_ids)
    void core.changed()
  })

  /** What was read here, by room and thread. The server's answer to it takes a while to come back, or longer when offline. */
  const readHere = new Map<string, ReadUpTo>()
  const timeOf = async (roomId: string, eventId: string): Promise<number> => {
    const {source} = await timeline.eventSource({room_id: roomId, event_id: eventId, include_original: false})
    return Number((JSON.parse(source) as {origin_server_ts?: unknown}).origin_server_ts) || 0
  }

  /** The server keeps how far you've read apart for each thread. The room shows those messages too, so reading them there counts here. */
  const lastRead = async (roomId: string, threadId: string | null): Promise<{receipt: string | null; here?: ReadUpTo}> => {
    const {main, threads} = await timeline.unreadDiagnostics({room_id: roomId, thread_roots: threadId === null ? [] : [threadId]})
    if (threadId === null) return {receipt: main.receipt_event_id, here: readHere.get(roomId)}
    const here = [readHere.get(roomId), readHere.get(placeOf(roomId, threadId))].filter(read => read !== undefined)
    return {
      receipt: threads.find(({root_event_id}) => root_event_id === threadId)?.receipt_event_id ?? null,
      here: here.sort((a, b) => (a.at ?? 0) - (b.at ?? 0)).at(-1),
    }
  }

  /** `threadId` is null for the room. */
  const inside = (threadId: string | null): Pick<ChatApi['reading'], 'firstUnread' | 'markRead'> => ({
    firstUnread: async roomId => {
      const room = timelineOf(roomId, threadId)
      await room.opened
      const {receipt, here} = await lastRead(roomId, threadId)
      const eventId = receipt ?? here?.eventId
      if (!eventId) return null
      const read: ReadUpTo = {eventId, at: room.items.find(item => item.event_id === eventId)?.timestamp ?? null}
      // Not waited for: the messages may show it sooner.
      if (read.at === null) timeOf(roomId, eventId).then(at => { read.at = at }, () => {})
      const latest = () => (here?.at && read.at !== null && here.at > read.at ? here : read)
      if (await loadBackTo(room, () => firstUnread(room.items, latest()).known)) return firstUnread(room.items, latest()).item?.event_id ?? null
      // Reading began before anything there is now, so all of it is unread. Without knowing that, guessing would mark it read.
      if (room.reachedStart && latest().at !== null) return room.items.find(item => !item.is_own && isMessage(item))?.event_id ?? null
      throw new Error('What was read last is too far back.')
    },
    markRead: async (roomId, upTo?: Message) => {
      const item = upTo ? core.item(upTo) : ifOpen(roomId, threadId)?.items.findLast(({event_id}) => event_id !== null)
      if (item?.event_id) readHere.set(placeOf(roomId, threadId), {eventId: item.event_id, at: item.timestamp})
      await told
      if (threadId === null) await timeline.markRead({room_id: roomId, event_id: upTo && eventIdOf(upTo), fully_read: true})
      else if (item?.event_id) await timeline.markRead({room_id: roomId, event_id: item.event_id, thread_root: threadId})
    },
  })

  const api: ChatApi['reading'] = {
    ...inside(null),
    typing: roomId => typing.get(roomId) ?? NOBODY,
    setTyping: async (roomId, on) => {
      if (sharing.typing) await messages.setTyping({room_id: roomId, typing: on})
    },
    sharing: () => sharing,
    share: async change => {
      sharing = {...sharing, ...change}
      localStorage.setItem(SHARING_KEY, JSON.stringify(sharing))
      void core.changed()
      told = tellEngine()
      await told
    },
  }
  return {api, inside, stop: stopListening}
}

/** The same list each time, so nothing is drawn again for it. */
const NOBODY: readonly string[] = []
