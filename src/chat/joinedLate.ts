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

const MOST_PAGES = 5
const LONGEST_MS = 30_000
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
  const shown = new WeakMap<RoomSummary, {said: object | number; summary: RoomSummary}>()
  /** There can be dozens after a start. */
  const inTurn = fewAtOnce(2, LONGEST_MS)

  const look = async (view: RoomListItemView, joining: string): Promise<Found['said']> => {
    const all = openTimeline(engine, view.room_id, async () => {})
    const last = () => all.items.findLast(item => item.event_id !== null && !isInPassing(item) && partsOf(item))
    try {
      await loadBackTo(all, () => last() !== undefined, MOST_PAGES)
      if (!all.items.some(({event_id: id, content}) => id === joining && content.kind === 'membership' && content.user_id === userId)) return null // a call
      const item = last()
      if (!item) {
        if (all.reachedStart && !all.items.some(isLocked)) return null
        throw new Error('Nothing that can be read has come yet')
      }
      const sender_label = personIn(view) === null ? nameOf(item.sender ?? '', item.sender_name, item.sender_name_ambiguous) : null
      return {preview: toPreview({...partsOf(item)!, own: item.is_own, sender_label}, {isAlone: personIn(view) !== null}), at: possibleTime(item.timestamp), server: serverOf(item.sender ?? '')}
    } finally {
      all.close()
    }
  }
  const start = (view: RoomListItemView, joining: string) => {
    const roomId = view.room_id
    const mine: Found = {joining, said: null}
    found.set(roomId, mine)
    const isCurrent = () => found.get(roomId) === mine
    void inTurn(async () => (isCurrent() ? look(view, joining) : null)).then(said => {
      if (!isCurrent()) return
      failures.delete(roomId)
      mine.said = said
      if (!said) return
      kept.keep(roomId, joining, said.at)
      changed()
    }).catch(error => {
      console.warn('What was said before this person joined isn’t known', error)
      if (!isCurrent()) return
      const times = failures.get(roomId) ?? 0
      failures.set(roomId, times + 1)
      if (times >= TRY_AGAIN_MS.length) return
      const timer = setTimeout(() => {
        timers.delete(timer)
        if (!isCurrent()) return
        found.delete(roomId)
        changed()
      }, TRY_AGAIN_MS[times])
      timers.add(timer)
    })
  }
  onDispose(engine.onEvent(event => {
    if (event.type !== 'sync_status' || event.state !== 'live' || !failures.size) return
    failures.forEach((_, roomId) => found.delete(roomId))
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
      if (servers && found.get(room.id)?.joining !== latest.event_id) start(view, latest.event_id)
      const said = found.get(room.id)?.said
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
