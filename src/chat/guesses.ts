import type {ChatCore} from './core'
import {fieldsOf, isId} from './raw'
import {within} from './until'

/** What people send that shows as no message of its own: reactions, what they take back, and edits. */
const KINDS = ['m.reaction', 'm.room.redaction', 'm.room.message', 'm.room.encrypted']
/** The newest ones of each kind. */
const MOST = 100
/** And what's kept of each room. */
const MOST_KEPT = 1000
/** The engine sets no limit. */
const ANSWER_MS = 10_000

/**
 * Whatever somebody sends, the engine takes for a sign that they've read all that was there. It says so like of a receipt, but with the time of what
 * they sent. So that time tells such a guess from what they said themselves.
 */
export const createGuesses = ({engine, onDispose}: ChatCore, known: (roomId: string) => void) => {
  /** By room and id, who sent what and when. */
  const sent = new Map<string, Map<string, {by: string; at: number}>>()
  const asked = new Map<string, Promise<void>>()
  const loaded = new Set<string>()
  const note = (roomId: unknown, event: unknown) => {
    const {event_id: id, sender: by, origin_server_ts: at, state_key: state} = fieldsOf(event)
    if (!isId(roomId) || !isId(id) || !isId(by) || typeof at !== 'number' || state !== undefined) return
    const inRoom = sent.get(roomId) ?? new Map<string, {by: string; at: number}>()
    sent.set(roomId, inRoom.set(id, {by, at}))
    if (inRoom.size > MOST_KEPT) inRoom.delete(inRoom.keys().next().value!)
  }
  // Turned on by `createNewReactions`. It comes before the engine's lists have what it's about.
  onDispose(engine.onEvent(event => { if (event.type === 'widget_room_event') note(fieldsOf(event.event).room_id, event.event) }))

  /** Finds out what was sent before achat started. The next one tries again after a failure. */
  const load = (roomId: string): Promise<void> => {
    const ask = asked.get(roomId) ?? within(ANSWER_MS, Promise.all(KINDS.map(type => engine.rpc.timeline.events({room_id: roomId, event_type: type, limit: MOST}))), 'The engine didn’t answer').then(all => {
      all.flat().forEach(event => note(roomId, event))
      loaded.add(roomId)
      known(roomId)
    }).catch((error: unknown) => {
      asked.delete(roomId)
      throw error
    })
    asked.set(roomId, ask)
    return ask
  }
  const isLoaded = (roomId: string): boolean => {
    if (!loaded.has(roomId) && !asked.has(roomId)) load(roomId).catch(error => console.warn('Whether somebody has read something isn’t known', error))
    return loaded.has(roomId)
  }
  return {
    load,
    /** Null if that isn't known, or not yet. */
    sentAt: (roomId: string, eventId: string): number | null => sent.get(roomId)?.get(eventId)?.at ?? (isLoaded(roomId), null),
    /** Also true as long as it isn't known. */
    isGuess: (roomId: string, personId: string, at: number): boolean =>
      !isLoaded(roomId) || [...sent.get(roomId)?.values() ?? []].some(one => one.by === personId && one.at === at),
  }
}
