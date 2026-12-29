import {EngineError} from '@/engine/engine'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {isRefused, type ChatCore} from './core'
import {isLocked} from './message'
import {fieldsOf} from './raw'
import {within} from './until'
import {askForValues} from './values'

const MOST_PAGES = 10
const ANSWER_MS = 30_000
const TRY_AGAIN_MS = 30_000

interface Room {
  hidden: Set<string>
  checked: Set<string>
  items: readonly TimelineItemView[]
  isAsking: boolean
  notBefore: number
}

/** What people share (`createValues`) is no message. But the engine lists all that it can't decrypt, and doesn't say what it points at.
 *  The server can, so it's asked where a conversation has something locked. */
export const createLockedValues = ({engine, changed}: Pick<ChatCore, 'engine' | 'changed'>) => {
  const rooms = new Map<string, Room>()
  const unchecked = ({items, checked}: Room) => items.filter(item => isLocked(item) && item.event_id !== null && !checked.has(item.event_id))

  const ask = async (roomId: string, room: Room) => {
    const locked = unchecked(room)
    const oldest = Math.min(...locked.map(({timestamp}) => timestamp))
    let from: string | null = null
    let isNews = false
    for (let page = 0; page < MOST_PAGES; page++) {
      const answer: Awaited<ReturnType<typeof askForValues>> = await within(ANSWER_MS, askForValues(engine, roomId, from), 'The server didn’t answer in time.')
      const events = answer.chunk.map(fieldsOf)
      for (const {event_id: id} of events) {
        if (typeof id !== 'string') continue
        isNews ||= !room.hidden.has(id)
        room.hidden.add(id)
      }
      from = answer.next_batch
      if (from === null || events.some(({origin_server_ts: time}) => Number(time) < oldest)) break
    }
    for (const {event_id: id} of locked) room.checked.add(id!)
    if (isNews) void changed(roomId)
  }
  const look = async (roomId: string, room: Room) => {
    if (room.isAsking || Date.now() < room.notBefore || !unchecked(room).length) return
    room.isAsking = true
    try {
      await ask(roomId, room)
    } catch (error) {
      if (isRefused(error)) for (const {event_id: id} of unchecked(room)) room.checked.add(id!)
      else room.notBefore = Date.now() + Math.max(TRY_AGAIN_MS, (error instanceof EngineError && error.retryAfterMs) || 0)
    } finally {
      room.isAsking = false
    }
    await look(roomId, room) // what came meanwhile
  }

  /** Without those that are known to be no messages. Finds out about the others. */
  return (roomId: string, items: readonly TimelineItemView[]): readonly TimelineItemView[] => {
    if (!items.some(isLocked)) return items
    const room = rooms.get(roomId) ?? {hidden: new Set(), checked: new Set(), items, isAsking: false, notBefore: 0}
    rooms.set(roomId, room)
    room.items = items
    void look(roomId, room)
    return items.filter(item => !isLocked(item) || !room.hidden.has(item.event_id ?? ''))
  }
}
