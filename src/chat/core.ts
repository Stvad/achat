import type {Engine} from '@/engine/engine'
import type {RoomListItemView, TimelineItemView} from '@/engine/generated/protocol'
import type {Message} from './api'

/** What the parts of the chat API, one file each, get from `createEngineChat`. */
export interface ChatCore {
  engine: Engine
  userId: string
  deviceId: string
  /** The engine's own view of a message, while its room or thread is open. */
  item(message: Message): TimelineItemView | null
  /** Every room the engine lists, spaces and replaced rooms included. */
  rooms(): readonly RoomListItemView[]
  /** Call after changing anything the interface reads, with the room if its messages are part of that. Resolves once the interface knows. */
  changed(messagesIn?: string): Promise<void>
  /** Runs when the chat ends. */
  onDispose(act: () => void): void
}

export const eventIdOf = ({eventId}: Message): string => {
  if (!eventId) throw new Error('This message hasn’t been sent yet.')
  return eventId
}
