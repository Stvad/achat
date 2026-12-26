import type {OutgoingText} from '@/chat/api'

/** What the text box is for right now, when that isn't a new message: a reply, an edit. */
export interface ComposerMode {
  /** Shown above the text box, next to a button that cancels. */
  label: string
  /** Text to start from. The person's own draft comes back afterwards. */
  text?: string
  send(text: OutgoingText): Promise<void>
}

export interface Draft {
  text: string
  mode: ComposerMode | null
}

interface Entry extends Draft {
  aside: string | null
}

export interface Composers {
  subscribe(listener: () => void): () => void
  read(roomId: string): Draft
  setText(roomId: string, text: string): void
  start(roomId: string, mode: ComposerMode): void
  /** Ends the mode. After sending, the text box is emptied too. */
  finish(roomId: string, how?: {sent?: boolean}): void
  /** Puts back text that didn't send, with its mode. What was typed since stays too. */
  restore(roomId: string, text: string, mode: ComposerMode | null): void
}

const EMPTY: Entry = {text: '', mode: null, aside: null}

const join = (...texts: (string | null)[]) => texts.filter(Boolean).join('\n')

export const createComposers = (): Composers => {
  const entries = new Map<string, Entry>()
  const listeners = new Set<() => void>()
  const get = (roomId: string) => entries.get(roomId) ?? EMPTY
  const set = (roomId: string, entry: Entry) => {
    entries.set(roomId, entry)
    listeners.forEach(listener => listener())
  }
  return {
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    read: get,
    setText: (roomId, text) => set(roomId, {...get(roomId), text}),
    start: (roomId, mode) => {
      const {text, aside} = get(roomId)
      set(roomId, mode.text === undefined ? {text: aside ?? text, mode, aside: null} : {text: mode.text, mode, aside: aside ?? text})
    },
    finish: (roomId, {sent = false} = {}) => {
      const {text, aside} = get(roomId)
      set(roomId, {text: aside ?? (sent ? '' : text), mode: null, aside: null})
    },
    restore: (roomId, text, mode) => {
      const now = get(roomId)
      if (mode) set(roomId, {text, mode, aside: now.mode ? join(now.text, now.aside) : now.text})
      else if (now.mode) set(roomId, {...now, aside: join(text, now.aside)})
      else set(roomId, {...now, text: join(text, now.text)})
    },
  }
}
