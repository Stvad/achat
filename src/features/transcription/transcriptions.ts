import type {ChatApi, Message} from '@/chat/api'
import {createCaption} from './spokenName'
import type {RunOptions, Transcriber} from './transcriber'
import type {Transcripts} from './transcripts'

export type SentMessage = Message & {eventId: string}

export interface Transcription {
  /** Null if there's none on this device. Undefined until that's known. */
  text: string | null | undefined
  /** Why it isn't on your own message. */
  notAdded: string | null
}

const UNKNOWN: Transcription = {text: undefined, notAdded: null}

/** What was said in each voice message. Lives outside the page, because work goes on when
 *  someone leaves the room. */
export const createTranscriptions = ({chat, transcriber, transcripts}: {
  chat: Pick<ChatApi, 'media' | 'changes' | 'room' | 'people'>
  transcriber: Transcriber
  transcripts: Transcripts
}) => {
  const known = new Map<string, Transcription>()
  const listeners = new Set<() => void>()
  /** A room and its thread can both show a message, and ask for it at once. The text goes on it once. */
  const keeping = new Map<string, Promise<void>>()
  const of = (eventId: string) => known.get(eventId) ?? UNKNOWN
  const set = (eventId: string, change: Partial<Transcription>) => {
    known.set(eventId, {...of(eventId), ...change})
    listeners.forEach(listener => listener())
  }

  /** Puts the text on your own message, for everyone. */
  const add = async (message: SentMessage) => {
    const {text} = of(message.eventId)
    if (!text) return
    // Without knowing who is in the room it isn't added at all: only its first text can ask Claude for something.
    const why = await createCaption(chat, message.roomId, text).then(caption => chat.changes.addCaption(message, caption)).then(
      added => (added ? null : 'The message has changed meanwhile.'), (error: Error) => error.message)
    set(message.eventId, {notAdded: why})
  }

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    of,
    look: async (eventId: string) => {
      if (known.has(eventId)) return
      const text = await transcripts.get(eventId).catch(error => {
        console.warn('Saved transcripts can’t be read', error)
        return null
      })
      if (!known.has(eventId)) set(eventId, {text})
    },
    add,
    run: async (message: SentMessage, options?: RunOptions) => {
      const {eventId, mine} = message
      const text = await transcriber.run(eventId, () => chat.media(message), options)
      if (text === null) return
      const keep = async () => {
        set(eventId, {text, notAdded: null})
        await transcripts.save(eventId, text).catch(error => console.warn('A transcript couldn’t be saved', error))
        if (mine) await add(message)
      }
      if (!keeping.has(eventId)) keeping.set(eventId, keep().finally(() => keeping.delete(eventId)))
      await keeping.get(eventId)
    },
  }
}
export type Transcriptions = ReturnType<typeof createTranscriptions>
