import type {Drafts, Mention, Message, OutgoingText} from './api'
import type {ChatCore} from './core'

/** Named for what a person typed, so signing out asks about it. */
const PART = 'refused'

const isMention = (value: unknown): value is Mention =>
  typeof value === 'object' && value !== null && 'userId' in value && 'text' in value && typeof value.userId === 'string' && typeof value.text === 'string'

/** Another version of achat may have written it. */
const unpack = (value: unknown): Refused | null => {
  const {message, body, mentions} = (value ?? {}) as {message?: Partial<Record<keyof Message, unknown>> | null; body?: unknown; mentions?: unknown}
  if (typeof body !== 'string' || ![message?.id, message?.eventId, message?.roomId, message?.senderId].every(part => typeof part === 'string')) return null
  return {message: message as unknown as Message, text: {body, mentions: Array.isArray(mentions) ? mentions.filter(isMention) : []}}
}

interface Refused {
  /** As it is without the change. */
  message: Message
  text: OutgoingText
}

/** The newest change of each message that the server refused. Nobody else has its words, so they're kept on the device until
 *  someone decides. */
export const createRefusedChanges = ({changed}: Pick<ChatCore, 'changed'>, drafts: Drafts) => {
  const all = new Map([...drafts.saved(PART)].flatMap(([id, value]) => {
    const refused = unpack(value)
    return refused ? [[id, refused] as const] : []
  }))
  const set = (messageId: string, refused: Refused | null) => {
    if (refused) all.set(messageId, refused)
    else if (!all.delete(messageId)) return
    // Without the content, because that of a file has its key.
    drafts.save(PART, messageId, refused && {message: {...refused.message, content: {}}, body: refused.text.body, mentions: refused.text.mentions ?? []})
    void changed()
  }
  return {
    keep: (message: Message, text: OutgoingText) => {
      // Taking a file's text away leaves no words, and it's there again.
      if (text.body && message.eventId) set(message.eventId, {message, text})
    },
    forget: (messageId: string) => set(messageId, null),
    of: ({eventId}: Message) => all.get(eventId ?? '') ?? null,
    /** As messages that say what they should have said. */
    in: (roomId: string): Message[] => [...all.values()].filter(({message}) => message.roomId === roomId)
      .map(({message, text}) => ({...message, body: text.body, status: 'failed', notSentBecause: 'The server refused it', isChanging: false})),
  }
}
export type RefusedChanges = ReturnType<typeof createRefusedChanges>
