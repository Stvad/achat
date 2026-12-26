import {placeOf} from '@/chat/timeline'
import type {Drafts, Mention, Message, OutgoingText} from '@/chat/api'

/** What the text box is for right now, when that isn't a new message: a reply, an edit. Only data,
 *  because it's kept when achat closes. */
export interface ComposerMode {
  /** The `composerModesFacet` contribution that sends it. */
  id: string
  /** The message it's about. */
  message: Message
  /** Shown above the text box, next to a button that cancels. */
  label: string
  /** Under the label, cut to one line: the words it's about. */
  quote?: string
  /** What's being answered, for controls beside the text box that send something themselves. Either `message` or nothing. */
  replyTo?: Message
  /** Text to start from. The person's own draft comes back afterwards. */
  text?: string
  /** Whom that text mentions. */
  mentions?: readonly Mention[]
}

export interface Draft {
  text: string
  mode: ComposerMode | null
  /** People picked for what's written here. Some may have been deleted from it since. */
  mentions: readonly Mention[]
}

type Text = Pick<Draft, 'text' | 'mentions'>

interface Entry extends Draft {
  /** The person's draft, while a mode with its own text is on. */
  aside: Text | null
  /** What's on its way out, until something else is sure to have it. */
  leaving: readonly Draft[]
}

export interface Composers {
  subscribe(listener: () => void): () => void
  read(roomId: string): Draft
  setText(roomId: string, text: string): void
  /** Once the text went elsewhere. The mode stays. */
  clear(roomId: string): void
  /** Remembers whom these words in the text stand for. */
  mention(roomId: string, mention: Mention): void
  /** What was already changed in another mode's text goes back to the draft. */
  start(roomId: string, mode: ComposerMode): void
  /** Ends the mode. */
  finish(roomId: string): void
  /** Empties the text box, ends the mode, and lets `act` send what was there. If that fails or achat closes
   *  meanwhile, it comes back. Rejects when it failed. */
  send(roomId: string, act: (text: OutgoingText, mode: ComposerMode | null) => Promise<void>): Promise<void>
  /** Puts back text that didn't send, with its mode, or adds some from elsewhere. What was typed since stays too. */
  restore(roomId: string, text: OutgoingText, mode: ComposerMode | null): void
  /** The same for a thread in the room. */
  in(threadId: string): Composers
  /** The text in a room's threads, by thread. The same object until it changes. */
  inThreads(roomId: string): ReadonlyMap<string, string>
}

const NOTHING: Text = {text: '', mentions: []}
const EMPTY: Entry = {...NOTHING, mode: null, aside: null, leaving: []}

/** Of two people for the same words, the one picked last. */
const both = (before: readonly Mention[], more: readonly Mention[]) => [...before.filter(({text}) => !more.some(mention => mention.text === text)), ...more]
const join = (first: Text, second: Text): Text => ({text: [first.text, second.text].filter(Boolean).join('\n'), mentions: both(first.mentions, second.mentions)})

const PART = 'text'

/** Without what isn't needed to send it. The content of a file has its key. */
const packMode = (mode: ComposerMode | null) => mode && {...mode, message: {...mode.message, content: {}}, replyTo: undefined, answers: !!mode.replyTo}
const packDraft = (draft: Draft) => ({text: draft.text, mentions: draft.mentions, mode: packMode(draft.mode)})
const pack = (entry: Entry) => {
  const {text, mode, aside, leaving} = entry
  return text || mode || aside || leaving.length ? {...packDraft(entry), aside, leaving: leaving.map(packDraft)} : null
}

type Unknown<T> = {[Key in keyof T]?: unknown}
const fields = <T,>(value: unknown): Unknown<T> => (typeof value === 'object' && value !== null ? value : {})
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

const unpackText = (value: unknown): Text => {
  const {text, mentions} = fields<Text>(value)
  return {
    text: typeof text === 'string' ? text : '',
    mentions: list(mentions).filter((mention): mention is Mention => [fields<Mention>(mention).userId, fields<Mention>(mention).text].every(part => typeof part === 'string')),
  }
}
const unpackMode = (value: unknown): ComposerMode | null => {
  const {id, message, label, quote, text, mentions, answers} = fields<ComposerMode & {answers: boolean}>(value)
  const {roomId, eventId, senderId} = fields<Message>(message)
  if (![id, label, roomId, eventId, senderId].every(part => typeof part === 'string')) return null
  return {
    id: id as string, label: label as string, message: message as Message,
    ...(typeof quote === 'string' && {quote}), ...(answers === true && {replyTo: message as Message}), ...(typeof text === 'string' && {text, mentions: unpackText({mentions}).mentions}),
  }
}
const unpackDraft = (value: unknown): Draft => ({...unpackText(value), mode: unpackMode(fields<Draft>(value).mode)})

export const createComposers = (drafts?: Drafts): Composers => {
  const entries = new Map<string, Entry>()
  const listeners = new Set<() => void>()
  let changes = 0
  const get = (roomId: string) => entries.get(roomId) ?? EMPTY
  const set = (roomId: string, change: Partial<Entry>) => {
    const entry = {...get(roomId), ...change}
    entries.set(roomId, entry)
    changes++
    drafts?.save(PART, roomId, pack(entry))
    listeners.forEach(listener => listener())
  }

  const restore: Composers['restore'] = (roomId, {body, mentions = []}, mode) => {
    const now = get(roomId)
    const failed = {text: body, mentions}
    if (mode?.text !== undefined) set(roomId, {...failed, mode, aside: join(now, now.aside ?? NOTHING)})
    else if (now.aside) set(roomId, {aside: join(failed, now.aside)})
    // Not put aside, because a mode without its own text, such as a reply, leaves everything in the box.
    else set(roomId, {...join(failed, now), mode: now.mode ?? mode})
  }

  drafts?.saved(PART).forEach((value, roomId) => {
    const {aside, leaving} = fields<Entry>(value)
    const draft = unpackDraft(value)
    const before = aside ? unpackText(aside) : null
    entries.set(roomId, draft.mode ? {...draft, aside: before, leaving: []} : {...join(draft, before ?? NOTHING), mode: null, aside: null, leaving: []})
    // Whether it got out isn't known. Better twice than not at all.
    // The last first, because each goes above what's there.
    list(leaving).map(unpackDraft).toReversed().forEach(({text, mentions, mode}) => restore(roomId, {body: text, mentions}, mode))
  })

  /** What `inThreads` gave, and after how many changes. Every message in a room asks on each key press. */
  const threads = new Map<string, {at: number; texts: ReadonlyMap<string, string>}>()
  const all: Composers = {
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    read: get,
    setText: (roomId, text) => set(roomId, {text}),
    clear: roomId => set(roomId, NOTHING),
    mention: (roomId, mention) => set(roomId, {mentions: both(get(roomId).mentions, [mention])}),
    start: (roomId, mode) => {
      const {text, mentions, aside, mode: before} = get(roomId)
      const changed = !aside || text !== before?.text ? {text, mentions} : NOTHING
      const draft = join(changed, aside ?? NOTHING)
      set(roomId, mode.text === undefined ? {...draft, mode, aside: null} : {text: mode.text, mentions: mode.mentions ?? [], mode, aside: draft})
    },
    finish: roomId => {
      const {text, mentions, aside} = get(roomId)
      set(roomId, {...(aside ?? {text, mentions}), mode: null, aside: null})
    },
    restore,
    send: async (roomId, act) => {
      const {text, mentions, mode, aside, leaving} = get(roomId)
      const body = text.trim()
      if (!body) return
      const gone: Draft = {text: body, mentions, mode}
      set(roomId, {...(aside ?? NOTHING), mode: null, aside: null, leaving: [...leaving, gone]})
      try {
        await act({body, mentions}, mode)
      } catch (error) {
        restore(roomId, {body, mentions}, mode)
        throw error
      } finally {
        set(roomId, {leaving: get(roomId).leaving.filter(one => one !== gone)})
      }
    },
    in: threadId => {
      const at = (roomId: string) => placeOf(roomId, threadId)
      return {
        ...all,
        read: roomId => all.read(at(roomId)),
        setText: (roomId, text) => all.setText(at(roomId), text),
        clear: roomId => all.clear(at(roomId)),
        mention: (roomId, mention) => all.mention(at(roomId), mention),
        start: (roomId, mode) => all.start(at(roomId), mode),
        finish: roomId => all.finish(at(roomId)),
        send: (roomId, act) => all.send(at(roomId), act),
        restore: (roomId, text, mode) => all.restore(at(roomId), text, mode),
      }
    },
    inThreads: roomId => {
      const before = threads.get(roomId)
      if (before?.at === changes) return before.texts
      const start = placeOf(roomId, '')
      const now = new Map([...entries].flatMap(([place, {text}]) => (place.startsWith(start) && text.trim() ? [[place.slice(start.length), text.trim()]] : [])))
      const isSame = before?.texts.size === now.size && [...now].every(([threadId, text]) => before.texts.get(threadId) === text)
      const texts = isSame ? before.texts : now
      threads.set(roomId, {at: changes, texts})
      return texts
    },
  }
  return all
}
