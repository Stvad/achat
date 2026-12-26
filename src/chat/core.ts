import type {Engine} from '@/engine/engine'
import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Message} from './api'

/** What the parts of the chat API, one file each, get from `createEngineChat`. */
export interface ChatCore {
  engine: Engine
  userId: string
  /** The engine's own view of a message, while its room is open. */
  item(message: Message): TimelineItemView | null
  /** Call after changing anything the interface reads. */
  changed(): void
}

/** The server's id for a message. A message has none until it's sent. */
export const eventIdOf = (core: ChatCore, message: Message): string => {
  const id = core.item(message)?.event_id
  if (!id) throw new Error('This message hasn’t been sent yet.')
  return id
}
