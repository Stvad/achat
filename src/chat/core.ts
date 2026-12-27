import type {Engine} from '@/engine/engine'
import type {RoomListItemView, TimelineItemView} from '@/engine/generated/protocol'
import type {Message} from './api'

/** What the parts of the chat API, one file each, get from `createEngineChat`. */
export interface ChatCore {
  engine: Engine
  userId: string
  deviceId: string
  /** The engine's own view of a sent message, while its room or thread is open. */
  item(message: Message): TimelineItemView | null
  /** Every room the engine lists, spaces and replaced rooms included. */
  rooms(): readonly RoomListItemView[]
  /** Call after changing anything the interface reads, with the room if its messages are part of that. Resolves once the interface knows. */
  changed(messagesIn?: string): Promise<void>
  /** Tells of a room where more happened than one sync brings: its open conversation starts over, and state
   *  that changed meanwhile was left out. */
  onGap(act: (roomId: string) => void): void
  /** Runs when the chat ends. */
  onDispose(act: () => void): void
}

export const fields = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? value as Record<string, unknown> : {})
/** What the sender put into an event, decrypted, also one that isn't loaded. */
export const contentOf = async (engine: Engine, roomId: string, eventId: string): Promise<Record<string, unknown>> => {
  const {source} = await engine.rpc.timeline.eventSource({room_id: roomId, event_id: eventId, include_original: false})
  return fields(fields(JSON.parse(source)).content)
}

/** When an event was sent, also one that isn't loaded. 0 if it doesn't say. */
export const sentAt = async (engine: Engine, roomId: string, eventId: string): Promise<number> => {
  const {source} = await engine.rpc.timeline.eventSource({room_id: roomId, event_id: eventId, include_original: false})
  return Number((JSON.parse(source) as {origin_server_ts?: unknown}).origin_server_ts) || 0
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
