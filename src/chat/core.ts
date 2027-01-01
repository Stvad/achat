import {EngineError, type Engine} from '@/engine/engine'
import type {RoomListItemView, TimelineItemView} from '@/engine/generated/protocol'
import type {Message} from './api'
import {tellApart} from './lookalike'

export type StateChange = Extract<TimelineItemView['content'], {kind: 'state_event'}> & Pick<TimelineItemView, 'event_id'>

/** What the parts of the chat API, one file each, get from `createEngineChat`. */
export interface ChatCore {
  engine: Engine
  userId: string
  deviceId: string
  /** The engine's own view of a sent message, while its room or thread is open. */
  item(message: Message): TimelineItemView | null
  /** Every room the engine lists, spaces and replaced rooms included. */
  rooms(): readonly RoomListItemView[]
  /** Once there are `rooms`, or it's known that there are none (`ChatApi.ready`), or the engine can't say. */
  listed: Promise<void>
  /** Call after changing anything the interface reads, with the room if its messages are part of that. Resolves once the interface knows. */
  changed(messagesIn?: string): Promise<void>
  /** Tells of a room where more happened than one sync brings: its open conversation starts over, and state
   *  that changed meanwhile was left out. */
  onGap(act: (roomId: string) => void): void
  /** Tells of changes of a room's state in its open conversation. `isNewest` unless they came from between, or because older ones were loaded.
   *  Before going by one, ask `isOfState`. */
  onState(act: (roomId: string, changes: readonly StateChange[], isNewest: boolean) => void): void
  /** Runs when the chat ends. */
  onDispose(act: () => void): void
}

export const fields = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? value as Record<string, unknown> : {})
/** An event by its id, decrypted, also one that isn't loaded. Asks the server each time. */
export const sourceOf = async (engine: Engine, roomId: string, eventId: string): Promise<Record<string, unknown>> =>
  fields(JSON.parse((await engine.rpc.timeline.eventSource({room_id: roomId, event_id: eventId, include_original: false})).source))
/** What the sender put into it. */
export const contentOf = async (engine: Engine, roomId: string, eventId: string): Promise<Record<string, unknown>> => fields((await sourceOf(engine, roomId, eventId)).content)
/** Also if nobody knows whether it is, so that nothing goes there readable by mistake. */
export const mayBeEncrypted = ({rooms}: Pick<ChatCore, 'rooms'>, roomId: string): boolean => rooms().find(({room_id}) => room_id === roomId)?.encrypted !== false
/** Whether a room was closed for a newer one (src/chat/replaced.ts), so that nobody reads what's written there. */
export const isClosed = ({rooms}: Pick<ChatCore, 'rooms'>, roomId: string): boolean => rooms().some(room => room.room_id === roomId && room.is_tombstoned)

/** When an event was sent, also one that isn't loaded. 0 if it doesn't say. */
export const sentAt = async (engine: Engine, roomId: string, eventId: string): Promise<number> => Number((await sourceOf(engine, roomId, eventId)).origin_server_ts) || 0

/** What to call each person in a room. Those who left are missing, and go by their ids. */
export const namesIn = async (engine: Engine, roomId: string): Promise<ReadonlyMap<string, string>> => {
  const members = await engine.rpc.members.list({room_id: roomId}).catch(() => [])
  return tellApart(members.map(({user_id: id, display_name: name}) => ({id, name})))
}

export const eventIdOf = ({eventId}: Message): string => {
  if (!eventId) throw new Error('This message hasn’t been sent yet.')
  return eventId
}

/** The engine replaces an item when it changes, so one that is the same object has the same result. */
export const remembered = <From extends object, To>(convert: (from: From) => To) => {
  const known = new WeakMap<From, To>()
  return (from: From): To => {
    if (!known.has(from)) known.set(from, convert(from))
    return known.get(from)!
  }
}

/** The Matrix server itself says that something isn't there, or isn't for this person. */
export const isRefused = (error: unknown) => error instanceof EngineError && ['M_FORBIDDEN', 'M_NOT_FOUND'].includes(error.errcode ?? '')
