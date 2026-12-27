import type {Drafts, Mention, Message, OutgoingText} from './api'
import type {ChatCore} from './core'

/** A change to a message, from when the engine has it until the server does, or until someone gives it up. */
export interface KeptChange {
  /** As it is without the change. */
  message: Message
  text: OutgoingText
  /** Nobody typed it, such as a transcript. It can be made again. */
  isMadeHere: boolean
  /** The engine's name for it, from when it's first sent. After a restart the engine uses the same. */
  transactionId: string | null
  isRefused: boolean
  at: number
}

const PART = 'changes'
/** One that was sent and heard no more of: achat ended just when the answer came. */
const FORGOTTEN_MS = 7 * 24 * 60 * 60 * 1000

const isMention = (value: unknown): value is Mention =>
  typeof value === 'object' && value !== null && 'userId' in value && 'text' in value && typeof value.userId === 'string' && typeof value.text === 'string'

/** Without the content, because that of a file has its key. */
const pack = ({message, text: {body, mentions}, ...more}: KeptChange) => ({...more, message: {...message, content: {}}, text: {body, mentions}})
/** Another version of achat may have written it. */
const unpack = (value: unknown): KeptChange[] => {
  const {message, text, isMadeHere, transactionId, isRefused, at} = (value ?? {}) as Partial<Record<keyof KeptChange, unknown>>
  const [{id, eventId, roomId, senderId}, {body, mentions}] = [message ?? {}, text ?? {}] as [Partial<Record<keyof Message, unknown>>, Partial<Record<keyof OutgoingText, unknown>>]
  if (![id, eventId, roomId, senderId, body].every(part => typeof part === 'string') || typeof at !== 'number') return []
  const isSent = typeof transactionId === 'string'
  if (isSent && isRefused !== true && Date.now() - at > FORGOTTEN_MS) return []
  return [{
    message: message as Message, text: {body: body as string, mentions: Array.isArray(mentions) ? mentions.filter(isMention) : []},
    isMadeHere: isMadeHere === true, transactionId: isSent ? transactionId : null, isRefused: isRefused === true, at,
  }]
}

/** Kept on the device, because the engine doesn't give back the words of one that's refused, also when that's after a restart. */
export const createKeptChanges = ({changed}: Pick<ChatCore, 'changed'>, drafts: Drafts) => {
  /** By message, in the order they're sent. */
  const all = new Map([...drafts.saved(PART)].map(([id, list]) => [id, (Array.isArray(list) ? list : []).flatMap(unpack)] as const))
  const of = ({eventId}: Message) => all.get(eventId ?? '') ?? []
  const set = (message: Message, list: readonly KeptChange[]) => {
    const id = message.eventId!
    if (list.length) all.set(id, [...list])
    else all.delete(id)
    drafts.save(PART, id, list.length ? list.map(pack) : null)
    void changed()
  }
  const refusedOf = (message: Message) => of(message).findLast(({isRefused}) => isRefused) ?? null
  return {
    waiting: (): readonly KeptChange[] => [...all.values()].flat().filter(({isRefused}) => !isRefused),
    refused: (): readonly KeptChange[] => [...all.values()].flat().filter(({isRefused}) => isRefused),
    refusedOf,
    /** Also when something about it has changed. */
    keep: (change: KeptChange) => set(change.message, of(change.message).includes(change) ? of(change.message) : [...of(change.message), change]),
    drop: (change: KeptChange) => { if (of(change.message).includes(change)) set(change.message, of(change.message).filter(other => other !== change)) },
    /** Refused ones as messages that say what they should have said. */
    failedIn: (roomId: string): Message[] => [...all.values()].flatMap(([one]) => {
      const refused = one?.message.roomId === roomId && refusedOf(one.message)
      return refused ? [{...refused.message, body: refused.text.body, status: 'failed', notSentBecause: 'The server refused it', isChanging: false}] : []
    }),
  }
}
export type KeptChanges = ReturnType<typeof createKeptChanges>
