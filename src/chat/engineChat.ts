import type {Engine} from '@/engine/engine'
import {askForJoinedRooms} from '@/engine/joinedRooms'
import type {RoomListItemView, TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, Happening, Message, RoomSummary, ThreadSummary} from './api'
import {createAnswers} from './answers'
import {createAround, createCentres, createFinding, idAround, NOT_AROUND, placeAround, readingAround, summaryAround, type AroundIn} from './around'
import {createArrivals} from './arrivals'
import {createAssembler} from './assemble'
import {createAttachments, waitForFile} from './attachments'
import {createBridgedChats} from './bridgedChats'
import {createCalls} from './calls'
import {createChanges} from './changes'
import {createLockedValues} from './lockedValues'
import {createNewestEdits} from './newestEdits'
import {createNewReactions} from './newReactions'
import {remembered, type ChatCore} from './core'
import {handOut} from './handedOut'
import {createDevices} from './devices'
import {applyDiffs} from './diffs'
import {createDrafts} from './drafts'
import {follow} from './follow'
import {guardSending} from './guardSending'
import {createConfirmed} from './confirmed'
import {createHappenings} from './happenings'
import {createHistory} from './history'
import {createIdentities} from './identities'
import {createInvitations} from './invitations'
import {createJoining} from './joining'
import {createLateReactions} from './lateReactions'
import {toOutgoing} from '../../shared/markdown'
import {mixedUpAmong} from './lookalike'
import {alone, isMessage, repliesTo, toDeleted, toMessage, type OwnMessage} from './message'
import {createNotifications} from './notifications'
import {createProvenRead} from './provenRead'
import {createOneMessage} from './oneMessage'
import {createOutbox} from './outbox'
import {createDeliveries} from './deliveries'
import {createUploads} from './uploads'
import {createExtensionFiles} from './extensionFiles'
import {createExtensionPictures} from './extensionPictures'
import {createOwnExtensions} from './ownExtensions'
import {createPeople} from './people'
import {createPictures} from './pictures'
import {createPins} from './pins'
import {createPlaces} from './places'
import {createOwnReactions} from './ownReactions'
import {createReactionRule} from './reactionRule'
import {createReactions} from './reactions'
import {createJoinedLate} from './joinedLate'
import {createLastSaid} from './lastSaid'
import {createLinkPreviews} from './linkPreviews'
import {createLive} from './live'
import {createModerating} from './moderating'
import {createReached} from './reached'
import {createReading, seenBy} from './reading'
import {answerTo, createReplies} from './replies'
import {createMarks, isShown, toRoom} from './rooms'
import {createSentAs} from './sentAs'
import {createReplaced} from './replaced'
import {createLoadedPictures} from './reminderPictures'
import {createReminders} from './reminders'
import {createRoomExtensions} from './roomExtensions'
import {createOwnLinkPreviews, previewParams} from './ownLinkPreviews'
import {createOwnProfile} from './ownProfile'
import {createRoomSettings} from './roomSettings'
import {createSearch} from './search'
import {createShared} from './shared'
import {createSpaces} from './spaces'
import {createThreadNews, createThreadsSince} from './threadNews'
import {withStart} from './threadStart'
import {createThreadList, createThreads, NO_THREAD, summarizeThreads, type ThreadIn} from './threads'
import {createUnreadReactions} from './unreadReactions'
import {createUnsentRooms} from './unsentRooms'
import {createUnstarted} from './unstarted'
import {createValues, withoutOurs} from './values'
import {createWhoHas} from './whoHas'
import {createVerification} from './verification'
import {createVerifyPerson} from './verifyPerson'
import {openTimeline, placeOf, roomOf, type Timeline} from './timeline'

const NOTIFY_MS = 200
/** Rooms, threads and older places kept up to date after leaving them, so going back is instant. */
const KEPT_OPEN = 5
/** One thread of each room doesn't count: on a wide screen it can be beside that room each time, and would take the place of another room. */
const isMoreThanKept = (places: readonly string[]) => {
  const isThread = (place: string) => place !== roomOf(place) && !place.startsWith(placeAround(roomOf(place), ''))
  return places.length - new Set(places.filter(isThread).map(roomOf)).size > KEPT_OPEN
}
const NOTHING: readonly never[] = []

export const createEngineChat = (engine: Engine, session: {userId: string; deviceId: string}): ChatApi & {dispose(): void} => {
  const {rpc} = engine
  const listeners = new Set<() => void>()
  const endings: (() => void)[] = []
  const stateListeners: Parameters<ChatCore['onState']>[0][] = []
  const gapListeners: ((roomId: string) => void)[] = [roomId => open.forEach((timeline, place) => place.startsWith(`${roomId} `) && timeline.catchUp())]
  let version = 0
  /** What `messages` and `happenings` returned for a room or thread (`placeOf`), until something in it changes. */
  const shown = new Map<string, {encrypted: boolean; messages: readonly Message[]; happenings: readonly Happening[]}>()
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
      const tellThese = tellResolved // one who listens can change something, and then there's another
      listeners.forEach(listener => listener())
      tellThese()
    }, atOnce ? 0 : Math.max(0, notifiedAt + NOTIFY_MS - Date.now()))
    return told
  }

  const rooms: RoomListItemView[] = []
  let shownRooms: readonly RoomSummary[] | null = null
  /** Whether the engine has said which rooms it had kept, and whether it has been in touch with the server or can't be. */
  let [isListed, hasSynced] = [false, false]
  const isReady = () => rooms.length > 0 || (isListed && hasSynced)
  let resolveListed = () => {}
  const listed = new Promise<void>(resolve => { resolveListed = resolve })
  const open = new Map<string, Timeline>()
  const summary = remembered(toRoom)
  const roomsChanged = (messagesIn?: string) => {
    shownRooms = null
    return changed(messagesIn)
  }

  let wasLive = true
  const stopListening = engine.onEvent(event => {
    // With nothing saved and no connection there's nothing to wait for.
    if (event.type !== 'sync_status' || event.state === 'syncing') return
    const isLive = event.state === 'live'
    if (isLive && !wasLive) open.forEach(timeline => timeline.catchUp())
    wasLive = isLive
    hasSynced = true
    if (isReady()) resolveListed()
    void changed()
  })

  const roomList = follow(engine, () => rpc.timeline.subscribeRoomList({}), () => {}, event => {
    if (event.type !== 'room_list_diff') return
    applyDiffs(rooms, event.diffs)
    isListed = true
    if (isReady()) resolveListed()
    roomsChanged()
    for (const [roomId, room] of open) {
      if (!reached.isOutdated(roomId)) continue
      reached.learn(roomId, null, room.items)
      const threads = `${roomId} `
      open.forEach((thread, place) => { if (place.startsWith(`${threads}$`)) reached.learn(roomId, place.slice(threads.length), thread.items) })
      void changed(roomId) // also if nothing was read: before, nobody could say
    }
  })
  roomList.started.catch(error => {
    console.error('The room list didn’t load', error)
    isListed = true
    resolveListed()
    void changed()
  })

  const centres = createCentres()
  const openAround = (roomId: string, eventId: string, place: string): Timeline => {
    const centre = centres.take(eventId)
    const timeline = openTimeline(engine, roomId, () => changed(place), null, {centre, putRight: items => lockedValues(roomId, items)})
    timeline.opened.then(() => {
      centres.learn(centre, timeline.items)
      followReactions(roomId, eventId, timeline)
    }, () => centres.giveBack(centre))
    return timeline
  }
  /** The older places that are on screen. */
  const lookedAt = new Set<string>()
  const followReactions = (roomId: string, eventId: string, list: Timeline) => {
    const place = placeAround(roomId, eventId)
    void late.follow(roomId, list, eventId, () => lookedAt.has(place) && open.get(place) === list)
  }
  const lookAround = (roomId: string, eventId: string) => {
    const place = placeAround(roomId, eventId)
    lookedAt.add(place)
    const list = openIn(roomId, null, eventId)
    list.opened.then(() => followReactions(roomId, eventId, list), () => {}) // `find` opens it again, or says that it can't
    return () => void lookedAt.delete(place)
  }
  const keepOpen = (roomId: string, threadId: string | null, around: string | null = null): Timeline => {
    unstarted.opened(roomId)
    const place = around === null ? placeOf(roomId, threadId) : placeAround(roomId, around)
    const known = open.get(place)
    if (known) {
      // Back to the end of the line, so that what's on screen is never the oldest.
      open.delete(place)
      open.set(place, known)
      if (threadId === null) moderating.lookAgain(roomId)
      return known
    }
    const own = around !== null ? openAround(roomId, around, place) : openTimeline(engine, roomId, atOnce => {
      // Not one that was closed meanwhile.
      if (threadId === null && open.get(place) === own) {
        calls.follow(roomId, own)
        newReactions.follow(roomId, own)
      }
      if (around === null && open.get(place)) reached.learn(roomId, threadId, open.get(place)!.items)
      return changed(place, atOnce)
    }, threadId, {startedOver: () => gapListeners.forEach(act => act(roomId)), arrive: sentAs.follow(), state: (...told) => { if (threadId === null) stateListeners.forEach(act => act(roomId, ...told)) }, putRight: items => lockedValues(roomId, items), hear: items => heard(roomId, items)})
    const timeline = threadId === null ? own : withStart(own, threadId, () => open.get(roomId)?.items ?? [])
    open.set(place, timeline)
    if (threadId === null) {
      moderating.look(roomId)
      opened(roomId)
    }
    // Not kept after a failure, so the next look tries again.
    timeline.opened.catch(() => open.get(place) === timeline && open.delete(place))
    while (isMoreThanKept([...open.keys()])) {
      const [oldest] = open.keys()
      open.get(oldest)!.close()
      open.delete(oldest)
      readers.delete(oldest)
      shown.delete(oldest)
      calls.forget(oldest)
      newReactions.forget(oldest)
    }
    return timeline
  }
  const sentAs = createSentAs()
  const lockedValues = createLockedValues({engine, onDispose: act => endings.push(act)}, roomId => {
    open.forEach((timeline, place) => { if (roomOf(place) === roomId) timeline.putRight() })
    void changed(roomId)
  })
  /** `threadId` is null for the room itself, here and below. */
  const openIn = (roomId: string, threadId: string | null, around: string | null = null): Timeline => {
    const timeline = keepOpen(roomId, threadId, around)
    // Only the room hears of a gap in syncing, so it's kept for as long as its threads. What's new is only in the
    // room too, for whoever looks at old messages.
    if (threadId !== null || around !== null) keepOpen(roomId, null)
    return timeline
  }
  const openRoom = (roomId: string) => openIn(roomId, null)

  /** Can send whatever happens, which only what's needed to verify someone may. */
  const unguarded: ChatCore = {
    engine, changed, ...session, rooms: () => rooms, listed, onDispose: act => endings.push(act), onGap: act => gapListeners.push(act), onState: act => stateListeners.push(act),
    item: ({roomId, threadId, eventId}) => {
      if (eventId === null) return null
      const places = [placeOf(roomId, null), placeOf(roomId, threadId), ...[...open.keys()].filter(place => place.startsWith(placeAround(roomId, '')))]
      for (const place of places) {
        const item = open.get(place)?.items.find(({event_id}) => event_id === eventId)
        if (item) return item
      }
      return null
    },
  }
  const {checkBeforeSending, hasChanged, ...identities} = createIdentities(unguarded)
  const {checkIsOpen, addTo, ...replaced} = createReplaced(unguarded, {
    ownIn: roomId => (open.get(roomId)?.items ?? []).flatMap(item => {
      // With a `send_state`, it hasn't come back from the server, and its time is this device's.
      const own = item.is_own && !item.send_state && readerOf(roomId).own(item)
      return own ? [alone(own)] : []
    }),
    changed: roomsChanged,
  })
  const checkMayWrite = async (roomId: string) => {
    checkIsOpen(roomId)
    await checkBeforeSending(roomId)
    checkIsOpen(roomId) // that can take a while
  }
  const core: ChatCore = {...unguarded, engine: guardSending(engine, checkMayWrite)}
  const readers = new Map<string, {own: (item: TimelineItemView) => OwnMessage | null; deleted: (item: TimelineItemView) => OwnMessage | null; assemble: ReturnType<typeof createAssembler>; happenings: ReturnType<typeof createHappenings>}>()
  const readerOf = (roomId: string, threadId: string | null = null, around: string | null = null) => {
    const place = around === null ? placeOf(roomId, threadId) : placeAround(roomId, around)
    const withId = (message: OwnMessage | null) => (message && around !== null ? {...message, id: idAround(message.id, around)} : message)
    const reader = readers.get(place) ?? {
      own: remembered((item: TimelineItemView) => {
        const message = withId(toMessage(item, roomId, session.userId, threadId))
        return message && {...message, transactionId: sentAs.of(item)}
      }),
      deleted: remembered((item: TimelineItemView) => withId(toDeleted(item, roomId, session.userId, threadId))), assemble: createAssembler(), happenings: createHappenings(session.userId),
    }
    readers.set(place, reader)
    return reader
  }
  // Null means the engine doesn't know yet.
  const isEncrypted = (roomId: string) => rooms.find(({room_id}) => room_id === roomId)?.encrypted !== false
  const late = createLateReactions(core)
  const confirms = createConfirmed(core, roomId => void changed(roomId))
  const loadedPictures = createLoadedPictures()
  const replies = createReplies(core, {
    isLoaded: (roomId, eventId) => !!open.get(roomId)?.items.some(item => item.event_id === eventId), // without opening it, because the room list asks too
    read: (roomId, item) => readerOf(roomId).own(item),
    isEncrypted,
  })
  const linkPreviews = createLinkPreviews(core)
  const since = createThreadsSince(core, session.deviceId)
  const live = createLive(core)
  const reading = createReading(core, openIn, (roomId, threadId) => open.get(placeOf(roomId, threadId)), {threadsSince: since, onThreadRead: roomId => news.refresh(roomId), isBefore: (eventId, other) => news.isBefore(eventId, other), missedIn: live.missedIn})
  /** What a program says in passing in a thread doesn't change it. */
  const saidLast = (roomId: string): string | null => {
    const room = rooms.find(({room_id}) => room_id === roomId)
    return (room && lastSaid.messageOf(room)?.eventId) ?? null
  }
  const news = createThreadNews(core, {since, itemsIn: roomId => open.get(roomId)?.items ?? [], readHere: reading.readHere, tellAgain: reading.tellAgain, wasHeard: reading.wasHeard, saidLast, changed: roomsChanged})
  const lastSaid = createLastSaid(core, () => {
    shownRooms = null
    void changed(undefined, true) // a step may be showing until then
  })
  const joinedLate = createJoinedLate(core, {ownBridges: () => invitations.servers(), changed: roomsChanged})
  const reached = createReached(core, {itemsIn: roomId => open.get(roomId)?.items ?? [], lastOf: lastSaid.messageOf, changed: roomsChanged})
  const unreadReactions = createUnreadReactions(core, roomsChanged)
  const unsentRooms = createUnsentRooms(core, roomsChanged)
  const drafts = createDrafts(session.userId)
  const edits = createNewestEdits(core, drafts, hasChanged)
  const moderating = createModerating(core)
  const {opened, heard, ...values} = createValues(core)
  const changes = createChanges(core, {begin: edits.begin, mayWrite: identities.mayWrite, mayDeleteOthers: moderating.mayDeleteOthers})
  const ownReactions = createOwnReactions(core, {inUsual: ({roomId, eventId}) => open.get(roomId)?.items.find(({event_id}) => event_id === eventId) ?? null, takeBack: late.takeBack})
  /** With what this person did to it that the engine doesn't show yet. */
  const withOwn = (item: TimelineItemView) => ownReactions.shown(edits.shown(item))
  const calls = createCalls(core)
  /** In a few words, also those that aren't loaded. */
  const quotesOf = (roomId: string, ids: readonly string[]) => {
    const wanted = new Set<string | null>(ids)
    const loaded = new Map((open.get(roomId)?.items ?? []).filter(({event_id}) => wanted.has(event_id)).map(item => [item.event_id, edits.shown(item)]))
    return ids.map(id => replies.quote(roomId, id, loaded))
  }
  const newReactions = createNewReactions(core, {quote: (roomId, eventId) => quotesOf(roomId, [eventId])[0], load: replies.load, changed: roomsChanged})
  /** `usual` is what the room has loaded up to the newest, where the replies are. */
  const threadsBegunIn = (roomId: string, items: readonly TimelineItemView[], usual: readonly TimelineItemView[]): Map<string, ThreadSummary> => {
    const newsIn = (threadId: string) => news.of(roomId, threadId)
    const begun = summarizeThreads(usual, readerOf(roomId).own, newsIn)
    if (items === usual) return begun
    const inUsual = new Set(usual.map(({event_id}) => event_id))
    const replies = Map.groupBy(usual.filter(isMessage), repliesTo)
    return new Map(items.flatMap((item): [string, ThreadSummary][] => {
      const id = item.event_id ?? ''
      const summary = inUsual.has(id) ? begun.get(id) : summaryAround(item, replies.get(id) ?? [], newsIn(id))
      return summary ? [[id, summary]] : []
    }))
  }
  const asAmbiguous = remembered((item: TimelineItemView): TimelineItemView => ({...item, sender_name_ambiguous: true}))
  /** The engine compares only those who are in the room now. Somebody who took the name of one who left would be taken for them. */
  const withSendersApart = (items: readonly TimelineItemView[]) => {
    const isMixedUp = mixedUpAmong(items.flatMap(({sender: id, sender_name: name}) => (id ? {id, name} : [])))
    return (item: TimelineItemView) => (!item.sender_name_ambiguous && isMixedUp(item.sender_name) ? asAmbiguous(item) : item)
  }
  const shownIn = (roomId: string, threadId: string | null, around: string | null): {messages: readonly Message[]; happenings: readonly Happening[]} => {
    const place = around === null ? placeOf(roomId, threadId) : placeAround(roomId, around)
    const timeline = openIn(roomId, threadId, around)
    const encrypted = isEncrypted(roomId)
    const before = shown.get(place)
    if (before?.encrypted === encrypted) return before
    const inRoom = (open.get(roomId)?.items ?? []).map(withOwn)
    const here = (around === null ? timeline.items : timeline.items.map(late.shown)).map(withOwn)
    const apart = withSendersApart([...inRoom, ...here])
    const items = here.map(apart)
    const usual = threadId === null && around === null ? items : inRoom.map(apart)
    const {own, deleted, assemble, happenings} = readerOf(roomId, threadId, around)
    // A thread can quote what only the room has loaded.
    const loaded = new Map([...usual, ...items].map(item => [item.event_id, item]))
    const isHere = (item: TimelineItemView) => threadId !== null || repliesTo(item) === null
    const seen = seenBy(items, session.userId, threadId, reached.told(roomId, threadId))
    if (threadId === null && around === null) news.learnLoaded(roomId, items)
    const begun = threadId === null ? threadsBegunIn(roomId, items, usual) : new Map<string, ThreadSummary>()
    const messages = handOut(assemble(items.filter(isHere).flatMap(item => {
      const eventId = item.event_id ?? ''
      const message = own(item) ?? (begun.has(eventId) || eventId === threadId ? deleted(item) : null)
      return message ? {own: message, others: {replyTo: replies.quoteIn(roomId, item, loaded), linked: replies.linkedIn(roomId, item, loaded), linkPreviews: linkPreviews.of(roomId, item), thread: begun.get(eventId) ?? null, seenBy: seen.get(eventId) ?? [], read: reached.of(roomId, threadId, item), isChanging: edits.isWaiting(eventId)}} : []
    })))
    const now = {encrypted, messages, happenings: threadId === null ? handOut(happenings(around === null ? calls.in(roomId, items, timeline.reachedStart) : calls.in(roomId, items, timeline.reachedStart, false).map(item => ({...item, id: idAround(item.id, around)})), new Set(messages.map(({id}) => id)), ({event_id: id}) => encrypted && id !== null && confirms(roomId, id, 'm.room.encryption'))) : NOTHING}
    shown.set(place, now)
    return now
  }
  const viewOf = (threadIn: ThreadIn, aroundIn: AroundIn = NOT_AROUND) => {
    const history = createHistory(roomId => openIn(roomId, threadIn(roomId), aroundIn(roomId)), threadIn)
    const {loadBackTo} = createHistory(roomId => openIn(roomId, threadIn(roomId)), threadIn)
    return {
      messages: (roomId: string) => shownIn(roomId, threadIn(roomId), aroundIn(roomId)).messages,
      happenings: (roomId: string) => shownIn(roomId, threadIn(roomId), aroundIn(roomId)).happenings,
      history: {...history, ...createFinding({usual: openRoom, around: (roomId, eventId) => openIn(roomId, null, eventId)}, {threadIn, aroundIn}, loadBackTo)},
      reading: readingAround(reading.inside(threadIn), aroundIn),
    }
  }
  const summaryOf = (room: RoomListItemView) => {
    const said = reached.addTo(room, lastSaid.addTo(room, newReactions.addTo(room, unreadReactions.addTo(room, unsentRooms.addTo(room, summary(room)))))) // first, because `messageOf` goes by it
    const message = lastSaid.messageOf(room)
    return joinedLate.addTo(room, addTo(room, news.addTo(said, message && !message.own ? message.eventId : null)))
  }
  const unstarted = createUnstarted(core, () => askForJoinedRooms(engine, session), roomsChanged)
  const {asEngine, joinIf, ...joining} = createJoining(core, unstarted, {isOwnBridge: server => !!invitations.servers()?.includes(server), isLive: live.isLive})
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }
  const {noteLeft, ...invitations} = createInvitations({...core, changed: roomsChanged}, {isLive: live.isLive, subscribe, join: joinIf})
  const loaded = {itemsIn: (roomId: string) => open.get(roomId)?.items ?? [], read: (roomId: string, item: TimelineItemView) => readerOf(roomId).own(item)}
  const outbox = createOutbox(core, {...loaded, edits})
  const uploads = createUploads(core, loaded)
  const deliveries = createDeliveries(core, loaded)
  const extensionFiles = createExtensionFiles(core)
  const chat: Omit<ChatApi, 'threads'> = {
    subscribe,
    version: () => version,
    live: live.isLive,
    ready: isReady,
    rooms: () => shownRooms ??= handOut(rooms.filter(room => isShown(room) && !unstarted.isUnstarted(room)).map(summaryOf)),
    room: roomId => {
      const room = rooms.find(({room_id}) => room_id === roomId)
      return room && isShown(room) ? handOut(summaryOf(room)) : null
    },
    ...viewOf(NO_THREAD),
    oneMessage: createOneMessage(core, (roomId, eventId) => {
      const place = [...open.keys()].find(place => (place === roomId || place.startsWith(placeOf(roomId, '$'))) && open.get(place)!.items.some(({event_id}) => event_id === eventId))
      const item = place !== undefined && open.get(place)!.items.find(({event_id}) => event_id === eventId)
      return item ? readerOf(roomId).own(edits.shown(item)) : null
    }),
    around: createAround(() => whole, aroundIn => viewOf(NO_THREAD, aroundIn), lookAround),
    sendText: async (roomId, text) => {
      const {mentions, ...outgoing} = toOutgoing(text)
      await core.engine.rpc.messages.send({room_id: roomId, ...outgoing, ...(text.plain && {formatted: null}), ...answerTo(text, mentions), ...previewParams(text.linkPreview)})
    },
    media: (message, onNotYet) => waitForFile(engine, message, onNotYet),
    attachments: createAttachments(core, uploads.handOver, loadedPictures),
    linkPreviews: createOwnLinkPreviews(core),
    places: createPlaces(core),
    drafts,
    replies: replies.api,
    pins: createPins(core, {quotesOf, lookAgain: replies.lookAgain, mayPin: moderating.mayPin}),
    outbox: {
      ...outbox,
      drop: async message => {
        const settle = uploads.givingUp(message)
        await outbox.drop(message)
        settle() // its file still goes if it's being delivered: which one that is can't be told surely, and a wrong one would be lost
      },
    },
    uploads: {...uploads.api, ...deliveries.api, of: message => deliveries.api.of(message) ?? uploads.api.of(message)},
    reactions: createReactions(core, ownReactions),
    reminders: createReminders(core, loadedPictures),
    changes: {
      ...changes,
      delete: async message => {
        await changes.delete(message)
        deliveries.deleted(message)
      },
    },
    marks: createMarks(core),
    pictures: createPictures(core),
    devices: createDevices(core),
    verification: createVerification(core),
    people: createPeople(core),
    joining: {
      ...joining,
      leave: async roomId => {
        noteLeft(roomId) // first, because whoever invited them can do it again at once
        await joining.leave(roomId)
      },
    },
    invitations,
    bridgedChats: createBridgedChats(core, {isLive: live.isLive, subscribe}),
    identities,
    verifyPerson: createVerifyPerson(unguarded, {identities, chatWith: asEngine}),
    roomExtensions: createRoomExtensions(core),
    replaced,
    ownExtensions: createOwnExtensions(core),
    extensionFiles,
    extensionPictures: createExtensionPictures(core, extensionFiles),
    arrivals: createArrivals(core),
    answers: createAnswers(unguarded, checkMayWrite),
    ownProfile: createOwnProfile(core),
    roomSettings: createRoomSettings(core),
    values: withoutOurs(values),
    whoHas: createWhoHas(values),
    search: createSearch(core),
    shared: createShared(core),
    spaces: createSpaces(core),
    notifications: createNotifications(core, createProvenRead(core, news, reading.readHere)),
    newReactions: newReactions.api,
    reactionNotifications: {...createReactionRule(core), isSettled: unreadReactions.isSettled},
  }
  const whole: ChatApi = {
    ...chat,
    threads: createThreads(chat, viewOf, createThreadList(core, news, {itemsIn: roomId => open.get(roomId)?.items ?? [], threadOf: async (roomId, item) => await open.get(roomId)?.threadOf(item) ?? null, marking: reading.marking, readHere: reading.readHere})),
  }
  return {
    ...whole,
    dispose: () => {
      stopListening()
      roomList.stop()
      news.stop()
      open.forEach(timeline => timeline.close())
      clearTimeout(scheduled)
      listeners.clear()
      endings.forEach(act => act())
    },
  }
}
