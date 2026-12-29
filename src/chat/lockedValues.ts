import {EngineError} from '@/engine/engine'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {isRefused, type ChatCore} from './core'
import {isLocked} from './message'
import {fieldsOf} from './raw'
import {within} from './until'
import {askForValues, VALUE} from './values'

const MOST_PAGES = 10
const ANSWER_MS = 30_000
const TRY_AGAIN_MS = 30_000

interface Room {
  /** The ids of those that have values. */
  values: Set<string>
  checked: Set<string>
  items: readonly TimelineItemView[]
  isAsking: boolean
}

/** What people share (`createValues`) is no message. But the engine lists all that it can't decrypt, and doesn't say what it points at.
 *  The server can, so it's asked where a conversation has something locked. `found` is called when that has turned out to be values.
 *  Returns what puts them right in a list: they become what the engine calls something that isn't shown, so nobody has to read them. */
export const createLockedValues = ({engine, onDispose}: Pick<ChatCore, 'engine' | 'onDispose'>, found: (roomId: string) => void) => {
  const rooms = new Map<string, Room>()
  let isOver = false
  onDispose(() => { isOver = true })
  const unchecked = ({items, checked}: Room) => items.filter(item => isLocked(item) && item.event_id !== null && !checked.has(item.event_id))

  const ask = async (roomId: string, room: Room) => {
    const locked = unchecked(room)
    const oldest = Math.min(...locked.map(({timestamp}) => timestamp))
    let from: string | null = null
    for (let page = 0; page < MOST_PAGES; page++) {
      const answer: Awaited<ReturnType<typeof askForValues>> = await within(ANSWER_MS, askForValues(engine, roomId, from), 'The server didn’t answer in time.')
      const events = answer.chunk.map(fieldsOf)
      for (const {event_id: id} of events) if (typeof id === 'string') room.values.add(id)
      from = answer.next_batch
      if (from === null || events.some(({origin_server_ts: time}) => Number(time) < oldest)) break
    }
    for (const {event_id: id} of locked) room.checked.add(id!)
    if (locked.some(({event_id: id}) => room.values.has(id!))) found(roomId)
  }
  const look = async (roomId: string, room: Room) => {
    if (isOver || room.isAsking || !unchecked(room).length) return
    room.isAsking = true
    let wait = 0
    try {
      await ask(roomId, room)
    } catch (error) {
      if (isRefused(error)) for (const {event_id: id} of unchecked(room)) room.checked.add(id!)
      else wait = Math.max(TRY_AGAIN_MS, (error instanceof EngineError && error.retryAfterMs) || 0)
    }
    if (wait) await new Promise(resolve => setTimeout(resolve, wait))
    room.isAsking = false
    await look(roomId, room) // what came meanwhile
  }

  return (roomId: string, items: TimelineItemView[]) => {
    if (!items.some(isLocked)) return
    const room = rooms.get(roomId) ?? {values: new Set(), checked: new Set(), items, isAsking: false}
    rooms.set(roomId, room)
    items.forEach((item, i) => {
      if (isLocked(item) && room.values.has(item.event_id ?? '')) items[i] = {...item, row: 'event', content: {kind: 'hidden_event', event_type: VALUE, content: null, redacts: null}}
    })
    room.items = items
    void look(roomId, room)
  }
}
