import type {LatestEventView, RoomListItemView, TimelineItemView} from '@/engine/generated/protocol'
import type {RoomSummary} from './api'
import {nameIn} from './answers'
import {bridgedChatIn} from './bridge'
import {fields, remembered, type ChatCore} from './core'
import {fewAtOnce} from './fewAtOnce'
import {loadBackTo} from './history'
import {isInPassing, isLocked} from './message'
import {nameOf} from './names'
import {inTime} from './people'
import {fieldsOf} from './raw'
import {personIn, toPreview} from './rooms'
import {possibleTime} from './time'
import {openTimeline} from './timeline'
import type {StateEvent} from './unstarted'
import {captionLine, wordsFor} from './words'

/** What a room shows in the list about the last thing said there. */
type Shown = Pick<RoomSummary, 'preview' | 'lastActivity'>
interface Said {
  /** The last edit's, or the message's own. */
  id: string
  eventId: string
  own: boolean
  shown: Shown
}
interface Found {
  /** The engine's view of the room that this was found out for, a new one whenever anything in it changes. */
  view: RoomListItemView
  /** Or that this person joined, or an answer of an extension, which the engine doesn't tell from what somebody wrote. */
  isStep: boolean
  /** The last thing said, which is the latest message itself unless that's a step in passing. Null if it couldn't be found. */
  said: Said | null
}

const NEARBY = 50
const MOST_PAGES = 5
/** The engine sets no limit. */
const [ONE_MS, PAGES_MS] = [10_000, 20_000]
const TRY_AGAIN_MS = [5_000, 20_000, 60_000]
/** Nobody has said anything in this room that this person could ever see. */
const NOTHING = Symbol('nothing')

/** An event as it's stored, so everything in it may be anything. */
export const readRaw = (event: unknown, me: string) => {
  const {event_id: id, sender, content, origin_server_ts: at} = fieldsOf(event)
  const {msgtype, 'm.relates_to': relation} = fieldsOf(content)
  const {rel_type: related, event_id: about} = fieldsOf(relation)
  const isEdit = related === 'm.replace'
  const isStep = msgtype === 'm.notice' && related === 'm.thread' && sender !== me
  return {
    id: String(id), sender, at: Number(at) || 0, isStep, byExtension: nameIn(fields(content)) !== null,
    edits: isEdit ? about : null,
    isSaid: !isStep && !isEdit && typeof msgtype === 'string' && msgtype !== 'm.key.verification.request',
  }
}

const partsOf = ({content}: TimelineItemView): Pick<LatestEventView, 'kind' | 'body'> | null => {
  switch (content.kind) {
    case 'message':
    case 'gallery': return {kind: 'text', body: wordsFor({kind: 'm.text', body: content.body, caption: null, voice: false, marked: false, html: content.html || null})}
    case 'cute': return {kind: 'text', body: content.body}
    case 'image':
    case 'video':
    case 'audio':
    case 'file': return {kind: content.kind === 'audio' && content.voice ? 'voice' : content.kind, body: captionLine(content)}
    case 'location': return {kind: 'location', body: content.body}
    case 'sticker': return {kind: 'sticker', body: ''}
    case 'poll': return {kind: 'poll', body: content.poll.question}
    default: return null
  }
}

/** The engine has no text for joining, nor for a call. */
const canBeJoining = ({kind, body, own}: LatestEventView) => kind === 'text' && body === '' && own
const canBeStep = (latest: LatestEventView) => (latest.kind === 'text' && latest.body !== '') || canBeJoining(latest)

const shownIn = ({preview, lastActivity}: RoomSummary): Shown => ({preview, lastActivity})
const withShown = remembered((room: RoomSummary) => remembered((shown: Shown): RoomSummary => ({...room, ...shown})))
/** What to show in place of the engine's latest message. */
const insteadIn = (found: Found | undefined): Shown | null => (found?.isStep && found.said?.shown) || null

/**
 * What a program says in passing in a thread, such as each step of @Claude's, neither moves its room up in the list
 * nor becomes its preview (decision 13). The engine's latest message doesn't say whether it's one, so that's looked up
 * among the stored messages: one of them when a room has a new one, and more only for a step.
 *
 * Neither does joining a chat from a bridge of this person's own. What it brings was there before, and may be from years ago. Any other
 * room that somebody joins is new to them, so there it counts.
 */
export const createLastSaid = ({engine, userId, onDispose}: ChatCore, changed: () => void, ownBridges: () => readonly string[] | null) => {
  const {timeline, room_state: roomState} = engine.rpc
  const found = new Map<string, Found>()
  /** What's being looked up. Only the newest counts, so that nothing slow keeps back what was said after it. */
  const looking = new Map<string, RoomListItemView>()
  const loading = new Map<string, Promise<Said | typeof NOTHING | null>>()
  /** Rooms where it couldn't be found out, and how often in a row. It's tried again by itself a few times, and with each new connection. */
  const failed = new Map<string, {times: number; isWaiting: boolean; timer?: ReturnType<typeof setTimeout>}>()

  /** One after the other, because after a start there's one for each room, and the engine has more important things to do. */
  let line: Promise<unknown> = Promise.resolve()
  /** The newest messages on this device, from the newest on. */
  const stored = (roomId: string, limit: number, type = 'm.room.message') => {
    const read = line.then(() => timeline.events({room_id: roomId, event_type: type, limit}))
    line = read.catch(() => {})
    return read.then(events => events.map(event => readRaw(event, userId)))
  }
  /** Somebody can join dozens at once. */
  const inTurn = fewAtOnce(2, 2 * PAGES_MS)
  /** Asks the server for its edits each time, also if it's stored. So not for every room, nor for each step. */
  const itemOf = async (roomId: string, eventId: string): Promise<TimelineItemView> => {
    const [item] = await inTime(timeline.eventItems({room_id: roomId, event_ids: [eventId]}), [], ONE_MS)
    if (!item) throw new Error('The message couldn’t be loaded')
    return item
  }
  const toSaid = (item: TimelineItemView, view: RoomListItemView, id = item.event_id!, at = item.timestamp, byExtension = false): Said | null => {
    const parts = partsOf(item)
    const {latest_event: latest} = view
    // The engine names nobody for what's one's own, so after joining it doesn't say whether it would.
    const isNamed = latest && canBeJoining(latest) ? personIn(view) === null : latest?.sender_label != null
    const sender_label = isNamed ? nameOf(item.sender ?? '', item.sender_name, item.sender_name_ambiguous) : null
    return parts && {id, eventId: item.event_id!, own: item.is_own, shown: {preview: toPreview({...parts, own: item.is_own, sender_label}, {byExtension, isAlone: personIn(view) !== null}), lastActivity: possibleTime(at)}}
  }

  const loadOlder = async (roomId: string, view: RoomListItemView): Promise<Said | typeof NOTHING | null> => {
    const all = openTimeline(engine, roomId, async () => {})
    const last = () => all.items.findLast(item => item.event_id !== null && !isInPassing(item) && partsOf(item))
    const loaded = loadBackTo(all, () => last() !== undefined, MOST_PAGES).catch(error => {
      console.warn('Older messages of a room with only steps didn’t load', error)
      return false
    })
    try {
      await inTime(loaded, false, PAGES_MS)
      const item = last()
      if (item) return toSaid(item, view)
      return all.reachedStart && !all.items.some(isLocked) ? NOTHING : null
    } finally {
      all.close()
    }
  }
  /** The server of the bridge that a room is from. The engine often has that only from its next start on. */
  const bridgeOf = async (roomId: string) => {
    const known = bridgedChatIn(await roomState.eventsRaw({room_id: roomId, event_type: 'm.bridge'}) as StateEvent[])
    return (known ?? bridgedChatIn(await inTurn(() => roomState.fullState({room_id: roomId})) as StateEvent[]))?.server ?? null
  }
  /** Once for all the steps that come meanwhile. */
  const olderOrNothing = (roomId: string, view: RoomListItemView): Promise<Said | typeof NOTHING | null> => {
    const running = loading.get(roomId) ?? inTurn(() => loadOlder(roomId, view)).finally(() => loading.delete(roomId))
    loading.set(roomId, running)
    return running
  }
  const older = async (roomId: string, view: RoomListItemView): Promise<Said | null> => {
    const said = await olderOrNothing(roomId, view)
    return said === NOTHING ? null : said
  }

  const look = async (view: RoomListItemView, latestId: string, room: RoomSummary): Promise<Found> => {
    const itself: Found = {view, isStep: false, said: {id: latestId, eventId: latestId, own: view.latest_event!.own, shown: shownIn(room)}}
    const isLatest = ({id}: {id: string}) => id === latestId
    if (canBeJoining(view.latest_event!)) {
      const servers = ownBridges()
      if (servers === null) return {view, isStep: true, said: null} // not known yet
      if (!servers.length || !(await stored(room.id, NEARBY, 'm.room.member')).some(isLatest) || !servers.includes(await bridgeOf(room.id) ?? '')) return itself
      const message = (await stored(room.id, NEARBY)).find(({isSaid}) => isSaid)
      const said = message ? toSaid(await itemOf(room.id, message.id), view) : null
      if (said) return {view, isStep: true, said}
      const before = failed.get(room.id)?.isWaiting ? null : await olderOrNothing(room.id, view)
      return before === NOTHING ? itself : {view, isStep: true, said: before}
    }
    const newest = (await stored(room.id, 1)).find(isLatest)
    if (newest && !newest.isStep && !newest.byExtension) return itself
    const events = await stored(room.id, NEARBY)
    const latest = events.find(isLatest)
    if (latest?.byExtension && !latest.isStep) return {view, isStep: true, said: {...itself.said!, shown: {...shownIn(room), preview: toPreview(view.latest_event!, {byExtension: true})}}}
    if (view.latest_event!.own) return itself
    // After missing some, the device can have only what came after it, such as an edit of something else.
    if (!(latest?.isStep ?? isInPassing(await itemOf(room.id, latestId)))) return itself
    const before = found.get(room.id)
    const message = events.find(({isSaid}) => isSaid)
    if (!message) {
      // With the one from the last time still there, nothing is missing in between. What's edited or deleted further back goes unnoticed.
      const isHere = (id: string | null | undefined) => events.some(event => event.id === id)
      // If what was said is here too, it's deleted.
      if (before?.said && isHere(before.view.latest_event?.event_id) && !isHere(before.said.id)) return {view, isStep: true, said: before.said}
      return {view, isStep: true, said: failed.get(room.id)?.isWaiting ? null : await older(room.id, view)}
    }
    const {id, at} = events.find(({edits, sender}) => edits === message.id && sender === message.sender) ?? message
    const {byExtension} = message
    if (before?.said?.id === id) return {view, isStep: true, said: {...before.said, eventId: message.id}}
    return {view, isStep: true, said: toSaid(await itemOf(room.id, message.id), view, id, at, byExtension) ?? await older(room.id, view)} // it can be deleted by now
  }

  const lookAgain = (roomIds: readonly string[]) => {
    roomIds.forEach(roomId => found.delete(roomId))
    changed()
  }
  const forget = (roomId: string) => {
    clearTimeout(failed.get(roomId)?.timer)
    failed.delete(roomId)
  }
  const tryLater = (roomId: string) => {
    const {times, isWaiting} = failed.get(roomId) ?? {times: 0, isWaiting: false}
    if (isWaiting) return
    const wait = TRY_AGAIN_MS[times]
    failed.set(roomId, {times: times + 1, isWaiting: true, timer: wait === undefined ? undefined : setTimeout(() => {
      failed.set(roomId, {times: times + 1, isWaiting: false})
      lookAgain([roomId])
    }, wait)})
  }
  const startLooking = (view: RoomListItemView, latestId: string, room: RoomSummary) => {
    if (looking.get(room.id) === view) return
    looking.set(room.id, view)
    const end = (result: Found) => {
      if (looking.get(room.id) !== view) return
      looking.delete(room.id)
      if (result.said) forget(room.id)
      else tryLater(room.id)
      const before = insteadIn(found.get(room.id))
      found.set(room.id, result)
      if (insteadIn(result) !== before) changed()
    }
    look(view, latestId, room).then(end, error => {
      console.warn('Couldn’t find the last thing said in a room', error)
      end({view, isStep: true, said: null})
    })
  }
  onDispose(engine.onEvent(event => {
    if (event.type !== 'sync_status' || event.state !== 'live' || !failed.size) return
    const roomIds = [...failed.keys()]
    roomIds.forEach(forget)
    lookAgain(roomIds)
  }))
  onDispose(() => failed.forEach(({timer}) => clearTimeout(timer)))

  /** What was said last, if the engine's latest message is a step. */
  const saidBefore = ({room_id: roomId, latest_event: latest}: RoomListItemView): Said | null => {
    const known = found.get(roomId)
    if (!latest || !canBeStep(latest) || !known?.isStep) return null
    const before = known.view.latest_event?.event_id
    // Only a step can be followed by another. What this person writes, and what follows an extension's answer, shows at once.
    const canGoOn = !latest.own && known.said?.id !== before
    return canGoOn || before === latest.event_id ? known.said : null
  }
  return {
    /** The same summary, with what was said last. The same object as long as nothing changes. */
    addTo: (view: RoomListItemView, room: RoomSummary): RoomSummary => {
      const latest = view.latest_event
      if (view.state !== 'joined' || !latest || latest.event_id === null) return room
      const known = found.get(room.id)
      if (!canBeStep(latest)) {
        const {event_id: id, own} = latest
        if (known?.view !== view) found.set(room.id, {view, isStep: false, said: {id, eventId: id, own, shown: shownIn(room)}})
        return room
      }
      const isKnown = known?.view.latest_event?.event_id === latest.event_id
      // What was said before a step can be changed or deleted meanwhile.
      if (!isKnown || (known.isStep && known.view !== view)) startLooking(view, latest.event_id, room)
      // Also while the next one is being looked at, or the room would go up in the list for a moment with each step.
      const said = saidBefore(view)
      return said ? withShown(room)(said.shown) : room
    },
    /** The message whose words `addTo` shows. Null while it's being sent. */
    messageOf: (view: RoomListItemView): {eventId: string; own: boolean} | null => {
      const {event_id: eventId = null, own = false} = view.latest_event ?? {}
      return saidBefore(view) ?? (eventId === null ? null : {eventId, own})
    },
  }
}
