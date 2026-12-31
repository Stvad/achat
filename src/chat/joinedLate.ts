import type {LatestEventView, RoomListItemView} from '@/engine/generated/protocol'
import {serverOf} from './address'
import type {RoomSummary} from './api'
import type {ChatCore} from './core'
import {fewAtOnce} from './fewAtOnce'
import {loadBackTo} from './history'
import {forgetKeptIds} from './keptIds'
import {partsOf} from './lastSaid'
import {isInPassing, isLocked} from './message'
import {nameOf} from './names'
import {fieldsOf} from './raw'
import {personIn, toPreview} from './rooms'
import {possibleTime} from './time'
import {openTimeline} from './timeline'
import {within} from './until'

const MOST_PAGES = 5
const LOAD_MS = 20_000
/** Only if even closing it hangs. */
const LONGEST_MS = 2 * LOAD_MS
const TRY_AGAIN_MS = [5_000, 60_000]
/** Then the user and the room. */
const KIND = 'achat.joined-late'

/** For signing out. */
export const forgetJoinedLate = forgetKeptIds(KIND)

interface Found {
  /** The event with which this person joined. */
  joining: string
  /** Null if nothing was said that they can see, or while it's being looked up. */
  said: {preview: string; at: number; server: string} | null
}

/** The engine has no words for joining, nor for a call. */
const isWordless = ({kind, body, own}: LatestEventView) => kind === 'text' && body === '' && own

/** When the last thing was said there, for the next start, or these chats would be at the top until they're looked at again. */
const createKept = (userId: string) => {
  const keyOf = (roomId: string) => `${KIND} ${userId} ${roomId}`
  return {
    at: (roomId: string, joining: string): number | null => {
      try {
        const {joining: kept, at} = fieldsOf(JSON.parse(localStorage.getItem(keyOf(roomId)) ?? 'null'))
        return kept === joining && typeof at === 'number' ? at : null
      } catch {
        return null
      }
    },
    keep: (roomId: string, joining: string, at: number) => {
      try {
        localStorage.setItem(keyOf(roomId), JSON.stringify({joining, at}))
      } catch {
        // The device is full. It's found out again.
      }
    },
    drop: (roomId: string) => localStorage.removeItem(keyOf(roomId)),
  }
}

/**
 * Whoever joins a chat after a bridge has filled it has their own joining as the last thing that happened there. For a bridge of their own,
 * the list goes by the last message before that. Any other room that somebody joins is new to them, so there it counts (decision 26).
 */
export const createJoinedLate = ({engine, userId, onDispose}: ChatCore, {ownBridges, changed}: {ownBridges(): readonly string[] | null; changed(): void}) => {
  const kept = createKept(userId)
  const found = new Map<string, Found>()
  const failures = new Map<string, number>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  /** To look at again, although it's the same joining. */
  const due = new Set<string>()
  const shown = new WeakMap<RoomSummary, {said: object | number; summary: RoomSummary}>()
  /** There can be dozens after a start. */
  const inTurn = fewAtOnce(2, LONGEST_MS)

  /** `isWhole`: there's nothing after it that can't be read yet. */
  const look = async (view: RoomListItemView, joining: string): Promise<{said: Found['said']; isWhole: boolean}> => {
    const all = openTimeline(engine, view.room_id, async () => {})
    let isOver = false
    const last = () => all.items.findLast(item => item.event_id !== null && !isInPassing(item) && partsOf(item))
    try {
      await within(LOAD_MS, loadBackTo(all, () => isOver || last() !== undefined, MOST_PAGES), 'The messages didn’t load in time.')
      if (!all.items.some(({event_id: id, content}) => id === joining && content.kind === 'membership' && content.user_id === userId)) return {said: null, isWhole: true} // a call
      const item = last()
      const isWhole = !all.items.slice(item ? all.items.indexOf(item) : 0).some(isLocked)
      if (!item) return {said: null, isWhole: isWhole && all.reachedStart}
      const sender_label = personIn(view) === null ? nameOf(item.sender ?? '', item.sender_name, item.sender_name_ambiguous) : null
      return {isWhole, said: {preview: toPreview({...partsOf(item)!, own: item.is_own, sender_label}, {isAlone: personIn(view) !== null}), at: possibleTime(item.timestamp), server: serverOf(item.sender ?? '')}}
    } finally {
      isOver = true
      all.close()
    }
  }
  const start = (view: RoomListItemView, joining: string, before: Found['said'] = null) => {
    const roomId = view.room_id
    const mine: Found = {joining, said: before}
    found.set(roomId, mine)
    due.delete(roomId)
    const isCurrent = () => found.get(roomId) === mine
    const again = () => {
      const times = failures.get(roomId) ?? 0
      failures.set(roomId, times + 1)
      if (times >= TRY_AGAIN_MS.length) return
      const timer = setTimeout(() => {
        timers.delete(timer)
        if (isCurrent()) start(view, joining, mine.said)
      }, TRY_AGAIN_MS[times])
      timers.add(timer)
    }
    void inTurn(async () => (isCurrent() ? look(view, joining) : null)).then(result => {
      if (!result || !isCurrent()) return
      if (result.isWhole) failures.delete(roomId)
      else again()
      if (!result.said) return
      mine.said = result.said
      if (ownBridges()?.includes(result.said.server)) kept.keep(roomId, joining, result.said.at)
      changed()
    }).catch(error => {
      console.warn('What was said before this person joined isn’t known', error)
      if (isCurrent()) again()
    })
  }
  onDispose(engine.onEvent(event => {
    if (event.type !== 'sync_status' || event.state !== 'live' || !failures.size) return
    failures.forEach((_, roomId) => due.add(roomId))
    failures.clear()
    changed()
  }))
  onDispose(() => {
    timers.forEach(clearTimeout)
    found.clear()
  })

  const withSaid = (room: RoomSummary, said: object | number, more: Partial<RoomSummary>) => {
    const before = shown.get(room)
    if (before?.said === said) return before.summary
    const summary = {...room, ...more}
    shown.set(room, {said, summary})
    return summary
  }
  return {
    /** The same summary, with what was said last. The same object as long as nothing changes. */
    addTo: (view: RoomListItemView, room: RoomSummary): RoomSummary => {
      const latest = view.latest_event
      if (view.state !== 'joined' || !latest?.event_id) return room
      if (!isWordless(latest)) {
        if (found.delete(room.id)) kept.drop(room.id)
        return room
      }
      const servers = ownBridges()
      if (servers?.length === 0) return room
      const known = found.get(room.id)
      const isKnown = known?.joining === latest.event_id
      if (servers && (!isKnown || due.has(room.id))) start(view, latest.event_id, isKnown ? known.said : null)
      const said = isKnown ? known.said : null
      if (said && servers) {
        if (servers.includes(said.server)) return withSaid(room, said, {preview: said.preview, lastActivity: said.at})
        kept.drop(room.id)
        return room
      }
      const at = kept.at(room.id, latest.event_id)
      return at === null ? room : withSaid(room, at, {lastActivity: at})
    },
  }
}
