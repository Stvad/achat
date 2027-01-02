import {placeOf, roomOf} from '@/chat/timeline'
import type {Drafts, Mention, Message, OutgoingText} from '@/chat/api'
import {withoutKeys} from '@/chat/withoutKeys'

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
  /** The person's draft that is for no message, while the box is for one. */
  aside: Text
  /** Written for other messages than the one in the box, which only ever holds words for one. They come to the
   *  box one by one, when what's there is sent or cancelled. So while the box is for no message, there are none, unless it's to answer one. */
  waiting: readonly Draft[]
  /** What's on its way out, until something else is sure to have it. */
  leaving: readonly Draft[]
  /** The message that it's for once that's here, such as from a notification. Until then the box is for no message, and others can wait. */
  answers: string | null
}

export interface Composers {
  subscribe(listener: () => void): () => void
  /** `answers` is the message that `answer` was called for, as long as `start` hasn't been. */
  read(roomId: string): Draft & Pick<Entry, 'answers'>
  setText(roomId: string, text: string): void
  /** Once the text went elsewhere. The mode stays. */
  clear(roomId: string): void
  /** Remembers whom these words in the text stand for. */
  mention(roomId: string, mention: Mention): void
  /** A mode with its own text replaces what's in the box, and any mode replaces a changed text of another one's.
   *  Those come back afterwards. Otherwise what's in the box is for this message from now on, with what was waiting for it.
   *  Going back to a change that was begun goes on with it. Not if the mode's own text is empty, because that's for
   *  who puts words in the box next. */
  start(roomId: string, mode: ComposerMode): void
  /** The first half of `start` for an answer to a message that may not be here yet: nothing that's written from now on is for another one. Call
   *  `start` once it's here, or `finish` if nobody waits for that any more. */
  answer(roomId: string, eventId: string): void
  /** Ends the mode. Its own text is thrown away, and words typed for a reply are kept, for no message. */
  finish(roomId: string): void
  /** Empties the text box, ends the mode, and lets `act` send what was there. If that fails or achat closes
   *  meanwhile, it comes back. Rejects when it failed. */
  send(roomId: string, act: (text: OutgoingText, mode: ComposerMode | null) => Promise<void>): Promise<void>
  /** Puts back text that didn't send, with its mode, or adds some from elsewhere. What was typed since stays too.
   *  If that's for another message, this one waits until it's sent or cancelled. */
  restore(roomId: string, text: OutgoingText, mode: ComposerMode | null): void
  /** All the words that wait there, whatever they're for. A change that nobody has made anything of isn't one of them. */
  unsent(roomId: string): string
  /** Takes those along to the text box of another room, for no message, because those of this room aren't there. They go
   *  above what's written there. */
  carry(roomId: string, to: string): void
  /** The same for a thread in the room. */
  in(threadId: string): Composers
  /** The text in a room's threads, by thread. The same object until it changes. */
  inThreads(roomId: string): ReadonlyMap<string, string>
  /** The rooms where words wait, also in their threads. The same object until it changes. */
  rooms(): ReadonlySet<string>
}

const NOTHING: Text = {text: '', mentions: []}
const EMPTY: Entry = {...NOTHING, mode: null, aside: NOTHING, waiting: [], leaving: [], answers: null}

/** Of two people for the same words, the one picked last. */
const both = (before: readonly Mention[], more: readonly Mention[]) => [...before.filter(({text}) => !more.some(mention => mention.text === text)), ...more]
/** Whom words mentioned that were deleted since says nothing about the same name in the others. */
const mentionedIn = ({text, mentions}: Text) => (text.trim() ? mentions : [])
const join = (first: Text, second: Text): Text => ({text: [first.text, second.text].filter(Boolean).join('\n'), mentions: both(mentionedIn(first), mentionedIn(second))})

const hasOwnText = (mode: ComposerMode | null) => mode?.text !== undefined
const isSame = (one: ComposerMode, other: ComposerMode) => one.id === other.id && one.message.eventId === other.message.eventId
const isSameReply = (one: ComposerMode, other: ComposerMode) => !hasOwnText(one) && isSame(one, other)
const isChanged = ({text, mode}: Draft) => !!text.trim() && text !== mode?.text

/** The text box once what was in it is dealt with. `words` are left over from it. */
const next = (words: Text, {aside, waiting: [first, ...waiting]}: Entry): Omit<Entry, 'leaving'> => {
  const draft = join(words, aside)
  return first ? {...first, aside: draft, waiting, answers: null} : {...draft, mode: null, aside: NOTHING, waiting: [], answers: null}
}

const wordsIn = ({text, mentions, mode, aside, waiting}: Entry): Text =>
  [...(hasOwnText(mode) && text === mode!.text ? [] : [{text, mentions}]), aside, ...waiting].reduce(join, NOTHING)

const PART = 'text'

/** Without what isn't needed to send it. */
const packMode = (mode: ComposerMode | null) => mode && {...mode, message: withoutKeys(mode.message), replyTo: undefined, answers: !!mode.replyTo}
const packDraft = (draft: Draft) => ({text: draft.text, mentions: draft.mentions, mode: packMode(draft.mode)})
const pack = (entry: Entry) => {
  const {text, mode, aside, waiting, leaving, answers} = entry
  // What waits is sorted in again at the start, like what was on its way.
  return text || mode || aside.text || leaving.length || waiting.length ? {...packDraft(entry), aside, answers, leaving: [...leaving, ...waiting].map(packDraft)} : null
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
    if (mode && (now.mode ? !isSameReply(mode, now.mode) : now.answers !== null)) set(roomId, {waiting: [{...failed, mode}, ...now.waiting]})
    else if (hasOwnText(mode)) set(roomId, {...failed, mode, aside: join(now, now.aside)})
    else if (hasOwnText(now.mode)) set(roomId, {aside: join(failed, now.aside)})
    // Not put aside, because a mode without its own text, such as a reply, leaves everything in the box.
    else set(roomId, {...join(failed, now), mode: now.mode ?? mode})
  }

  const finish: Composers['finish'] = roomId => {
    const now = get(roomId)
    set(roomId, next(hasOwnText(now.mode) ? NOTHING : {text: now.text, mentions: now.mentions}, now))
  }

  drafts?.saved(PART).forEach((value, roomId) => {
    const {aside, leaving, answers} = fields<Entry>(value)
    const draft = unpackDraft(value)
    const before = unpackText(aside)
    entries.set(roomId, {...EMPTY, ...(draft.mode ? {...draft, aside: before} : join(draft, before)), answers: typeof answers === 'string' ? answers : null})
    // Whether it got out isn't known. Better twice than not at all.
    // The last first, because each goes above what's there.
    list(leaving).map(unpackDraft).toReversed().forEach(({text, mentions, mode}) => restore(roomId, {body: text, mentions}, mode))
    // Nobody waits for that message any more. What was typed for it isn't for one that comes to the box now.
    if (get(roomId).answers !== null) finish(roomId)
  })

  /** What `inThreads` gave, and after how many changes. Every message in a room asks on each key press. */
  const threads = new Map<string, {at: number; texts: ReadonlyMap<string, string>}>()
  let rooms: {at: number; ids: ReadonlySet<string>} = {at: -1, ids: new Set()}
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
      // Or what's written here would go there. `roomId` can be a thread's place, which begins with its room.
      if ([mode.message, mode.replyTo].some(message => message && message.roomId !== roomId.split(' ')[0])) throw new Error('That’s about a message in another conversation.')
      const {text, mentions, mode: before, aside, waiting} = get(roomId)
      const isForThis = (one: Draft) => isSameReply(one.mode!, mode)
      if (!hasOwnText(mode) && !hasOwnText(before)) set(roomId, {mode, answers: null, waiting: waiting.filter(one => !isForThis(one))})
      else {
        const inBox = {text, mentions, mode: before}
        const written = before && isChanged(inBox) ? [inBox, ...waiting] : waiting
        const begun = mode.text ? written.find(one => isSame(one.mode!, mode)) : undefined
        const own = begun ?? {text: mode.text!, mentions: mode.mentions ?? []}
        const draft = before ? aside : join({text, mentions}, aside) // something can lie aside while a message is waited for
        const box = hasOwnText(mode) ? {text: own.text, mentions: own.mentions, aside: draft} : {...draft, aside: NOTHING}
        set(roomId, {...box, mode, answers: null, waiting: written.filter(one => one !== begun && !isForThis(one))})
      }
      // The last first, because each goes above what's there.
      waiting.filter(isForThis).toReversed().forEach(one => restore(roomId, {body: one.text, mentions: one.mentions}, mode))
    },
    answer: (roomId, eventId) => {
      const {text, mentions, mode, aside, waiting} = get(roomId)
      const inBox = {text, mentions, mode}
      const isChange = hasOwnText(mode)
      set(roomId, {...join(isChange ? NOTHING : inBox, aside), aside: NOTHING, mode: null, answers: eventId, waiting: isChange && isChanged(inBox) ? [inBox, ...waiting] : waiting})
    },
    finish,
    restore,
    send: async (roomId, act) => {
      const now = get(roomId)
      const {text, mentions, mode} = now
      const body = text.trim()
      if (!body) return
      const gone: Draft = {text: body, mentions, mode}
      set(roomId, {...next(NOTHING, now), leaving: [...now.leaving, gone]})
      try {
        await act({body, mentions}, mode)
      } catch (error) {
        const since = get(roomId)
        // It was for a message that hadn't come, so it's no part of what's for another one.
        if (now.answers !== null && (since.mode || since.answers !== null)) set(roomId, {aside: join({text: body, mentions}, since.aside)})
        else restore(roomId, {body, mentions}, mode)
        throw error
      } finally {
        set(roomId, {leaving: get(roomId).leaving.filter(one => one !== gone)})
      }
    },
    unsent: roomId => wordsIn(get(roomId)).text.trim(),
    carry: (roomId, to) => {
      const {text, mentions} = wordsIn(get(roomId))
      // First there, or it could be on neither side if achat closes.
      if (text.trim()) restore(to, {body: text, mentions}, null)
      set(roomId, {...EMPTY, leaving: get(roomId).leaving})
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
        answer: (roomId, eventId) => all.answer(at(roomId), eventId),
        finish: roomId => all.finish(at(roomId)),
        send: (roomId, act) => all.send(at(roomId), act),
        restore: (roomId, text, mode) => all.restore(at(roomId), text, mode),
        unsent: roomId => all.unsent(at(roomId)),
        carry: (roomId, to) => all.carry(at(roomId), to),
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
    rooms: () => {
      if (rooms.at === changes) return rooms.ids
      const now = new Set([...entries].flatMap(([place, entry]) => (wordsIn(entry).text.trim() ? [roomOf(place)] : [])))
      const isSame = rooms.ids.size === now.size && [...now].every(id => rooms.ids.has(id))
      rooms = {at: changes, ids: isSame ? rooms.ids : now}
      return rooms.ids
    },
  }
  return all
}
