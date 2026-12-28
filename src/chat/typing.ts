import type {ChatCore} from './core'
import {fieldsOf} from './raw'

/** Matrix tells a room that somebody is typing, but not in which thread. So achat tells the others' devices that apart, with
 *  this, right before. It's not encrypted: the server knows of each message which thread it's in, too. */
export const TYPING_IN = 'dev.achat.typing_in'

/** The server keeps it for each device that's away, so it isn't said each time, but also for those that open achat meanwhile. */
const AGAIN_MS = 60_000
/** Longer than that, so that it holds for as long as somebody goes on writing. */
const HOLDS_MS = 90_000
/** What was kept for a device that was away says nothing any more. The clocks of two devices rarely agree. */
const OLD_MS = 5 * 60_000
/** In a bigger room it would be too much to send. */
const MOST_PEOPLE = 50

/** The same list each time, so nothing is drawn again for it. */
const NOBODY: readonly string[] = []

/** Who is typing where. A null thread is the room itself, which is also where somebody is whose app doesn't say. */
export const createTyping = ({engine, userId, rooms, changed, onDispose}: ChatCore, mayTell: () => boolean) => {
  const {messages, members, widgets} = engine.rpc
  /** By room. */
  const typing = new Map<string, readonly string[]>()
  /** By room and person, only those in a thread. */
  const places = new Map<string, {threadId: string; until: number}>()
  const keyOf = (roomId: string, person: string) => `${roomId} ${person}`
  const threadOf = (roomId: string, person: string): string | null => {
    const place = places.get(keyOf(roomId, person))
    return place && Date.now() < place.until ? place.threadId : null
  }

  const hearPlace = (event: unknown) => {
    const {type, sender, content} = fieldsOf(event)
    const {room_id: roomId, thread_id: threadId, at} = fieldsOf(content)
    if (type !== TYPING_IN || typeof sender !== 'string' || typeof roomId !== 'string' || typeof at !== 'number') return
    if (!(Math.abs(Date.now() - at) < OLD_MS) || !rooms().some(room => room.room_id === roomId)) return
    if (typeof threadId === 'string') places.set(keyOf(roomId, sender), {threadId, until: Date.now() + HOLDS_MS})
    else places.delete(keyOf(roomId, sender))
    void changed()
  }
  // These come only since src/chat/calls.ts has asked for them, which it does when a room opens.
  onDispose(engine.onEvent(event => {
    if (event.type === 'widget_to_device') return hearPlace(event.event)
    if (event.type !== 'typing') return
    typing.set(event.room_id, event.user_ids)
    void changed()
  }))

  /** What this person did last, by room. */
  const newest = new Map<string, object>()
  const writingIn = new Map<string, string | null>()
  /** One after the other in each room, so that none overtakes another. */
  const telling = new Map<string, Promise<void>>()
  /** Where the others take this person to be. Missing if that isn't known, as after a start: they may remember a thread from before. */
  const told = new Map<string, {threadId: string | null; at: number}>()
  /** Whether the others know that it's there. */
  const tellPlace = async (roomId: string, threadId: string | null, isOver: () => boolean): Promise<boolean> => {
    const last = told.get(roomId)
    if (last?.threadId === threadId && (threadId === null || Date.now() - last.at < AGAIN_MS)) return true
    const others = (await members.list({room_id: roomId, memberships: ['join']})).filter(({user_id: id}) => id !== userId)
    if (others.length > MOST_PEOPLE) return threadId === null // which is where everybody is there
    if (isOver()) return false
    told.delete(roomId) // one that fails can have arrived
    const at = Date.now()
    const content = {room_id: roomId, thread_id: threadId, at}
    await widgets.sendToDevice({event_type: TYPING_IN, encrypted: false, messages: Object.fromEntries(others.map(({user_id: id}) => [id, {'*': content}]))})
    told.set(roomId, {threadId, at})
    return true
  }

  return {
    in: (roomId: string, threadId: string | null): readonly string[] => {
      const all = typing.get(roomId) ?? NOBODY
      const there = all.filter(person => threadOf(roomId, person) === threadId)
      return there.length === all.length ? all : there.length ? there : NOBODY
    },
    /** Rather says nothing than that it's somewhere else. */
    tell: async (roomId: string, threadId: string | null, isTyping: boolean): Promise<void> => {
      // A pause in one place says nothing of the other, where somebody may have gone on.
      if (!isTyping && writingIn.get(roomId) !== threadId) return
      writingIn.set(roomId, threadId)
      const now = {}
      newest.set(roomId, now)
      const isOver = () => newest.get(roomId) !== now || !mayTell()
      const before = telling.get(roomId)
      const mine = (async () => {
        await before?.catch(() => {})
        if ((isTyping && !await tellPlace(roomId, threadId, isOver)) || isOver()) return // it may have ended meanwhile
        await messages.setTyping({room_id: roomId, typing: isTyping})
      })()
      telling.set(roomId, mine)
      await mine
    },
  }
}
