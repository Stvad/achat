import type {Engine} from '@/engine/engine'
import type {RoomListItemView, TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, Message, RoomSummary, ThreadSummary} from './api'
import {createAssembler} from './assemble'
import {createAttachments, fetchFile} from './attachments'
import {createChanges} from './changes'
import type {ChatCore} from './core'
import {applyDiffs} from './diffs'
import {createDrafts} from './drafts'
import {follow} from './follow'
import {createHistory} from './history'
import {createJoining} from './joining'
import {toOutgoing} from './markdown'
import {didFail, isMessage, messageId, repliesTo, toDeleted, toMessage, type OwnMessage} from './message'
import {createNotifications} from './notifications'
import {createOutbox} from './outbox'
import {createPeople} from './people'
import {createPictures} from './pictures'
import {createPlaces} from './places'
import {createReactions} from './reactions'
import {createReading, seenBy} from './reading'
import {answerTo, createReplies} from './replies'
import {createMarks, isShown, toRoom} from './rooms'
import {createReminders} from './reminders'
import {createRoomExtensions} from './roomExtensions'
import {createRoomSettings} from './roomSettings'
import {createSearch} from './search'
import {createSpaces} from './spaces'
import {createThreadNews, createThreadsSince} from './threadNews'
import {createThreadList, createThreads, NO_THREAD, type ThreadIn} from './threads'
import {possibleTime} from './time'
import {openTimeline, placeOf, type Timeline} from './timeline'

const NOTIFY_MS = 200
/** Rooms and threads kept up to date after leaving them, so going back is instant. */
const KEPT_OPEN = 5

/** The engine replaces an item when it changes, so one that is the same object has the same result. */
const remembered = <From extends object, To>(convert: (from: From) => To) => {
  const known = new WeakMap<From, To>()
  return (from: From): To => {
    if (!known.has(from)) known.set(from, convert(from))
    return known.get(from)!
  }
}

export const createEngineChat = (engine: Engine, session: {userId: string; deviceId: string}): ChatApi & {dispose(): void} => {
  const {rpc} = engine
  const listeners = new Set<() => void>()
  const endings: (() => void)[] = []
  let version = 0
  /** What `messages` returned for a room or thread (`placeOf`), until something in it changes. */
  const shown = new Map<string, {encrypted: boolean; messages: readonly Message[]}>()
  let scheduled: ReturnType<typeof setTimeout> | undefined
  let told: Promise<void> = Promise.resolve()
  let tellResolved = () => {}
  let notifiedAt = 0

  // One sync brings many events. Collapse them into one render, without delaying a lone one. What
  // someone sends doesn't wait for that: the view goes there while it's on its way, which can be short.
  const changed = (messagesIn?: string, atOnce = false): Promise<void> => {
    // Its threads can quote what changed in a room, or was looked up.
    if (messagesIn) shown.forEach((_, place) => (place === messagesIn || place.startsWith(`${messagesIn} `)) && shown.delete(place))
    if (scheduled === undefined) told = new Promise(resolve => { tellResolved = resolve })
    else if (!atOnce) return told
    clearTimeout(scheduled)
    scheduled = setTimeout(() => {
      scheduled = undefined
      notifiedAt = Date.now()
      version++
      listeners.forEach(listener => listener())
      tellResolved()
    }, atOnce ? 0 : Math.max(0, notifiedAt + NOTIFY_MS - Date.now()))
    return told
  }

  const rooms: RoomListItemView[] = []
  let shownRooms: readonly RoomSummary[] | null = null
  let ready = false
  const open = new Map<string, Timeline>()
  const summary = remembered(toRoom)

  const stopListening = engine.onEvent(event => {
    // With nothing saved and no connection there's nothing to wait for.
    if (event.type !== 'sync_status' || event.state === 'syncing') return
    ready = true
    void changed()
  })

  const roomList = follow(engine, () => rpc.timeline.subscribeRoomList({}), () => {}, event => {
    if (event.type !== 'room_list_diff') return
    applyDiffs(rooms, event.diffs)
    shownRooms = null
    void changed()
  })
  roomList.started.catch(error => console.error('The room list didn’t load', error))

  /** `threadId` is null for the room itself, here and below. */
  const openIn = (roomId: string, threadId: string | null): Timeline => {
    const place = placeOf(roomId, threadId)
    const known = open.get(place)
    if (known) {
      // Back to the end of the line, so that what's on screen is never the oldest.
      open.delete(place)
      open.set(place, known)
      return known
    }
    const timeline = openTimeline(engine, roomId, atOnce => changed(place, atOnce), threadId)
    open.set(place, timeline)
    // Not kept after a failure, so the next look tries again.
    timeline.opened.catch(() => open.get(place) === timeline && open.delete(place))
    const [oldest] = open.keys()
    if (open.size > KEPT_OPEN) {
      open.get(oldest)!.close()
      open.delete(oldest)
      readers.delete(oldest)
      shown.delete(oldest)
    }
    return timeline
  }
  const openRoom = (roomId: string) => openIn(roomId, null)

  const core: ChatCore = {
    engine, changed, ...session, rooms: () => rooms, onDispose: act => endings.push(act),
    item: ({roomId, threadId, id, eventId}) => {
      // One that a draft kept is from an earlier page, where the engine counted from the start too.
      const [room, thread] = [null, threadId].map(shownIn => open.get(placeOf(roomId, shownIn))?.items.find(item => (eventId === null ? messageId(item, shownIn) === id : item.event_id === eventId)))
      return room ?? thread ?? null
    },
  }
  const readers = new Map<string, {own: (item: TimelineItemView) => OwnMessage | null; deleted: (item: TimelineItemView) => OwnMessage | null; assemble: ReturnType<typeof createAssembler>}>()
  const readerOf = (roomId: string, threadId: string | null = null) => {
    const place = placeOf(roomId, threadId)
    const reader = readers.get(place) ?? {
      own: remembered((item: TimelineItemView) => toMessage(item, roomId, session.userId, threadId)),
      deleted: remembered((item: TimelineItemView) => toDeleted(item, roomId, session.userId, threadId)), assemble: createAssembler(),
    }
    readers.set(place, reader)
    return reader
  }
  // Null means the engine doesn't know yet.
  const isEncrypted = (roomId: string) => rooms.find(({room_id}) => room_id === roomId)?.encrypted !== false
  const replies = createReplies(core, {
    isLoaded: (roomId, eventId) => openRoom(roomId).items.some(item => item.event_id === eventId),
    read: (roomId, item) => readerOf(roomId).own(item),
    isEncrypted,
  })
  const since = createThreadsSince(core, session.deviceId)
  const reading = createReading(core, openIn, (roomId, threadId) => open.get(placeOf(roomId, threadId)), {threadsSince: since, onThreadRead: roomId => news.refresh(roomId)})
  const news = createThreadNews(core, {since, readHere: reading.readHere, changed: roomId => {
    shownRooms = null
    void changed(roomId)
  }})
  /** By their first message. Counted here, because the engine's own count is missing for threads from further
   *  back. What's loaded goes up to the newest message, so with a thread's first one come all the others. */
  const threadsIn = (roomId: string, items: readonly TimelineItemView[]): Map<string, ThreadSummary> => {
    const threads = new Map<string, ThreadSummary>()
    items.forEach(item => {
      const threadId = repliesTo(item)
      if (threadId === null || !isMessage(item)) return
      const thread = threads.get(threadId) ?? {replies: 0, lastAt: 0, unread: news.of(roomId, threadId).unread, failed: false}
      if (didFail(item)) thread.failed = true
      else Object.assign(thread, {replies: thread.replies + 1, lastAt: possibleTime(item.timestamp)})
      threads.set(threadId, thread)
    })
    return threads
  }
  const asDeleted = remembered((item: TimelineItemView): TimelineItemView => ({...item, reactions: [],
    content: {kind: 'redacted', reason: null, redacted_by: null, redaction_id: null, pruned: false}}))
  /** When the message a thread is about is deleted, the engine tells the room, but often not the thread. */
  const withDeletedStart = (roomId: string, threadId: string | null, items: readonly TimelineItemView[]) => {
    const isStart = ({event_id}: TimelineItemView) => event_id === threadId
    const isDeleted = threadId !== null && open.get(roomId)?.items.find(isStart)?.content.kind === 'redacted'
    return isDeleted ? items.map(item => (isStart(item) ? asDeleted(item) : item)) : items
  }
  const messagesIn = (roomId: string, threadId: string | null): readonly Message[] => {
    const place = placeOf(roomId, threadId)
    const items = withDeletedStart(roomId, threadId, openIn(roomId, threadId).items)
    const encrypted = isEncrypted(roomId)
    const before = shown.get(place)
    if (before?.encrypted === encrypted) return before.messages
    const {own, deleted, assemble} = readerOf(roomId, threadId)
    // A thread can quote what only the room has loaded.
    const loaded = new Map([...(open.get(roomId)?.items ?? []), ...items].map(item => [item.event_id, item]))
    const isHere = (item: TimelineItemView) => threadId !== null || repliesTo(item) === null
    const seen = seenBy(items, item => isHere(item) && isMessage(item))
    if (threadId === null) news.learnLoaded(roomId, items)
    const begun = threadId === null ? threadsIn(roomId, items) : new Map<string, ThreadSummary>()
    const messages = assemble(items.filter(isHere).flatMap(item => {
      const eventId = item.event_id ?? ''
      const message = own(item) ?? (begun.has(eventId) || eventId === threadId ? deleted(item) : null)
      return message ? {own: message, others: {replyTo: replies.quoteIn(roomId, item, loaded), thread: begun.get(eventId) ?? null, seenBy: seen.get(eventId) ?? []}} : []
    }))
    shown.set(place, {encrypted, messages})
    return messages
  }
  const viewOf = (threadIn: ThreadIn) => ({
    messages: (roomId: string) => messagesIn(roomId, threadIn(roomId)),
    history: createHistory(roomId => openIn(roomId, threadIn(roomId)), threadIn),
    reading: reading.inside(threadIn),
  })
  const chat: Omit<ChatApi, 'threads'> = {
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    version: () => version,
    ready: () => ready || rooms.length > 0,
    rooms: () => shownRooms ??= rooms.filter(isShown).map(room => news.addTo(summary(room))),
    room: roomId => {
      const room = rooms.find(({room_id}) => room_id === roomId)
      return room && isShown(room) ? news.addTo(summary(room)) : null
    },
    ...viewOf(NO_THREAD),
    sendText: async (roomId, text) => {
      const {mentions, ...outgoing} = toOutgoing(text)
      await rpc.messages.send({room_id: roomId, ...outgoing, ...answerTo(text, mentions)})
    },
    media: message => fetchFile(engine, message),
    attachments: createAttachments(core),
    places: createPlaces(core),
    drafts: createDrafts(session.userId),
    replies: replies.api,
    outbox: createOutbox(core),
    reactions: createReactions(core),
    reminders: createReminders(core),
    changes: createChanges(core),
    marks: createMarks(core),
    pictures: createPictures(core),
    people: createPeople(core),
    joining: createJoining(core),
    roomExtensions: createRoomExtensions(core),
    roomSettings: createRoomSettings(core),
    search: createSearch(core),
    spaces: createSpaces(core),
    notifications: createNotifications(core),
  }
  return {
    ...chat,
    threads: createThreads(chat, viewOf, createThreadList(core, news, {itemsIn: roomId => open.get(roomId)?.items ?? [], markRead: reading.markRead})),
    dispose: () => {
      stopListening()
      roomList.stop()
      reading.stop()
      news.stop()
      open.forEach(timeline => timeline.close())
      clearTimeout(scheduled)
      listeners.clear()
      endings.forEach(act => act())
    },
  }
}
