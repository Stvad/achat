import type {Engine} from '@/engine/engine'
import type {SubscriptionId, TimelineItemView} from '@/engine/generated/protocol'
import type {Message} from './api'

/** What the parts of the chat API, one file each, get from `createEngineChat`. */
export interface ChatCore {
  engine: Engine
  userId: string
  deviceId: string
  /** The engine's own view of a message, while its room is open. */
  item(message: Message): TimelineItemView | null
  /** The timeline a message is shown from, for calls that change what it shows. Null for the newest messages. */
  subscription(message: Message): SubscriptionId | null
  /** Call after changing anything the interface reads, with the room if its messages are part of that. Resolves once the interface knows. */
  changed(messagesIn?: string): Promise<void>
}

export const eventIdOf = ({eventId}: Message): string => {
  if (!eventId) throw new Error('This message hasn’t been sent yet.')
  return eventId
}
