/** What the text box is for right now, when that isn't a new message: a reply, an edit. */
export interface ComposerMode {
  id: string
  /** Shown above the text box, next to a button that cancels. */
  label: string
  /** Text to start from. The person's own draft comes back afterwards. */
  text?: string
  send(text: string): Promise<void>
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
}

const EMPTY_DRAFT: Draft = {text: '', mode: null}
const EMPTY: Entry = {...EMPTY_DRAFT, aside: null}

export const createComposers = (): Composers => {
  const entries = new Map<string, Entry>()
  const drafts = new Map<string, Draft>()
  const listeners = new Set<() => void>()
  const get = (roomId: string) => entries.get(roomId) ?? EMPTY
  const set = (roomId: string, entry: Entry) => {
    entries.set(roomId, entry)
    drafts.set(roomId, {text: entry.text, mode: entry.mode})
    listeners.forEach(listener => listener())
  }
  return {
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    read: roomId => drafts.get(roomId) ?? EMPTY_DRAFT,
    setText: (roomId, text) => set(roomId, {...get(roomId), text}),
    start: (roomId, mode) => {
      const {text, aside} = get(roomId)
      set(roomId, mode.text === undefined ? {text: aside ?? text, mode, aside: null} : {text: mode.text, mode, aside: aside ?? text})
    },
    finish: (roomId, {sent = false} = {}) => {
      const {text, aside} = get(roomId)
      set(roomId, {text: aside ?? (sent ? '' : text), mode: null, aside: null})
    },
  }
}
