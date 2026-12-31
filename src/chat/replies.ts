import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, OutgoingText, Quote, TrustIssue} from './api'
import {messagesLinkedIn} from './address'
import {atMost} from './atMost'
import {eventIdOf, isClosed, isRefused, remembered, type ChatCore} from './core'
import {tellApart} from './lookalike'
import type {OwnMessage} from './message'
import {LIVE_NAME, placeName} from './places'
import {pictureInEvent, quotedPicture} from './quotedPictures'
import {toTrustIssue, trustIssueOfSource} from './trust'
import {inWords, parseFormatted, wordsFor} from './words'

type Original = Omit<Quote, 'id'>

const UNKNOWN: Original = {state: 'unknown', senderName: null, text: '', picture: null, trustIssue: null}
const GONE: Original = {...UNKNOWN, state: 'gone'}

/** Older clients put the words a reply answers in front of it, as lines starting with `>`, and first who said them. The engine
 *  knows them by the same start, and takes them out of loaded messages. */
const withoutFallback = (body: string) => body.replace(/^> (\* )?<.*\n(> .*\n)*\n?/, '')

/** What the engine needs to know to answer a message, whatever is sent. It works out the thread and whom
 *  to notify by itself only for messages it has kept. */
export const answerTo = ({replyTo, threadId = null}: Pick<OutgoingText, 'replyTo' | 'threadId'>, mentions: readonly string[] = []) => {
  if (!replyTo) return {thread_root: threadId, mentions: [...mentions]}
  return {
    in_reply_to: eventIdOf(replyTo),
    thread_root: replyTo.threadId ?? threadId,
    mentions: [...new Set(replyTo.mine ? mentions : [...mentions, replyTo.senderId])],
  }
}

/** Its name in the specification, or before it's there. */
const LIVE_LOCATION = /^(m|org\.matrix\.msc3672)\.beacon_info$/

type Unknown<T extends string> = {[key in T]?: unknown} | null | undefined
type Content = Unknown<'msgtype' | 'body' | 'filename' | 'format' | 'formatted_body' | 'org.matrix.msc3245.voice' | typeof HIDDEN | 'm.new_content' | 'm.relates_to'>
/** An event that's looked up by itself. Somebody else wrote it, so nothing about its shape is certain. */
interface Source {
  type?: unknown
  sender?: unknown
  event_id?: unknown
  state_key?: unknown
  content?: Content
  unsigned?: Unknown<'m.relations'>
}
const parse = (source: string) => JSON.parse(source) as Source

const FILES = ['m.image', 'm.video', 'm.audio', 'm.file']
const GALLERY = 'dm.filament.gallery'
/** How a sender hides a file. The engine tells it of photos and videos. */
const HIDDEN = 'page.codeberg.everypizza.msc4193.spoiler'
const isHidden = (content: Content) => content?.[HIDDEN] === true
const text = (value: unknown) => (typeof value === 'string' ? value : null)
/** As the engine takes it: any format counts, and HTML with nothing in it to show doesn't. */
const htmlOf = (content: Content): string | null => {
  const html = text(content?.format) === null ? null : text(content?.formatted_body)
  return html !== null && parseFormatted(html).textContent.trim() ? html : null
}
/** The same words as `inWords` has for it once it's loaded, so with the engine's rules for what's a caption. */
const wordsOf = ({type, content}: Source, isAnswer = false): string | null => {
  if (typeof type === 'string' && LIVE_LOCATION.test(type)) return LIVE_NAME
  const [body, filename, msgtype] = [text(content?.body), text(content?.filename), text(content?.msgtype) ?? '']
  if (body === null) return null
  const said = {body, caption: null, voice: false, marked: false, html: null}
  if (type === 'm.sticker') return wordsFor({...said, kind: type})
  if (msgtype === 'm.location') return placeName(body)
  if (msgtype === GALLERY) return wordsFor({...said, kind: 'gallery', caption: body, html: htmlOf(content)})
  if (!FILES.includes(msgtype)) return wordsFor({...said, kind: 'm.text', body: isAnswer ? withoutFallback(body) : body, html: htmlOf(content)})
  const isCaption = filename !== null && filename !== body
  return wordsFor({
    kind: msgtype, body: filename ?? body, caption: isCaption ? body : null, html: isCaption ? htmlOf(content) : null,
    voice: msgtype === 'm.audio' && !!content?.['org.matrix.msc3245.voice'], marked: isHidden(content),
  })
}
type Relation = Unknown<'rel_type' | 'event_id' | 'm.in_reply_to'>
const relationOf = ({content}: Source) => content?.['m.relates_to'] as Relation

export const readSource = (source: string): {sender: string; text: string} | null => {
  const event = parse(source)
  const words = wordsOf(event, !!relationOf(event)?.['m.in_reply_to'])
  return typeof event.sender === 'string' && words !== null ? {sender: event.sender, text: words} : null
}

/** Its latest edit, as the server says. Null without one. */
const editOf = (original: Source): string | null => {
  const relations = original.unsigned?.['m.relations'] as Unknown<'m.replace'>
  const id = (relations?.['m.replace'] as Unknown<'event_id'>)?.event_id
  return typeof id === 'string' ? id : null
}

/** The message that an event edits or deletes. */
const changedBy = ({content}: TimelineItemView): unknown => {
  if (content.kind !== 'hidden_event') return null
  const raw = content.content as Unknown<'redacts' | 'm.relates_to'>
  const about = raw?.['m.relates_to'] as Relation
  if (content.event_type === 'm.room.redaction') return content.redacts ?? raw?.redacts
  return about?.rel_type === 'm.replace' ? about.event_id : null
}

const ANSWER_MS = 30_000
/** Others decide how many messages there are to look up, by what they pin, quote and link to. */
const AT_ONCE = 4
/** The engine fetches a message's key from the backup only once it couldn't decrypt it, so a look too early finds nothing to read. */
const KEY_COMES_WITHIN_MS = [1000, 4000]
const isLocked = (found: Found | null) => found !== null && parse(found.source).type === 'm.room.encrypted'
/** The engine sets no limit to a request in a browser. */
export const inTime = <T>(work: Promise<T>): Promise<T> =>
  Promise.race([work, new Promise<never>((_, reject) => { setTimeout(reject, ANSWER_MS, new Error('The server didn’t answer in time.')) })])

type Found = Awaited<ReturnType<ChatCore['engine']['rpc']['timeline']['eventSource']>>

/** What it says and shows instead, if that is an edit of the original. The same rules as the engine has for loaded messages
 *  (`check_validity_of_replacement_events`): the server says which event it is, so it could be any. */
const newVersion = (original: Found, edit: Found): {text: string; source: Source} | null => {
  const [before, after] = [parse(original.source), parse(edit.source)]
  const about = relationOf(after)
  const isEdit = about?.rel_type === 'm.replace' && about.event_id === before.event_id && relationOf(before)?.rel_type !== 'm.replace'
    && after.sender === before.sender && after.type === before.type && after.state_key === undefined && before.state_key === undefined
    && (edit.encrypted || !original.encrypted)
  const source = {type: after.type, content: after.content?.['m.new_content'] as Content}
  const words = isEdit ? wordsOf(source) : null
  return words === null ? null : {text: words, source}
}

/** A message can have as many links as fit in it, and each of these may have to be fetched. */
const MOST_LINKED = 3
/** Remembered, because mentions are links too, and this is asked of every message whenever one changes. */
const linksOf = remembered(({content}: TimelineItemView) => {
  const {html, caption, body} = content as {html?: unknown; caption?: string | null; body?: string}
  return messagesLinkedIn(html, caption ?? body)
})
/** Only those of the same room, which everyone who reads this is in. */
const linkedOf = (roomId: string, item: TimelineItemView): readonly string[] =>
  [...new Set(linksOf(item).filter(link => link.roomId === roomId && link.eventId !== item.in_reply_to?.event_id && link.eventId !== item.event_id).map(({eventId}) => eventId))].slice(0, MOST_LINKED)

const SEVEREST = ['warning', 'note', 'sign'] as const
const severest = (issues: readonly (TrustIssue | null)[]): TrustIssue | null =>
  SEVEREST.map(level => issues.find(issue => issue?.level === level)).find(Boolean) ?? null

/**
 * What messages answer, and which others of their room they link to.
 *
 * Which message one answers is not encrypted, so a dishonest server can put any message there,
 * one it made up included. So a quote carries the original's own warning, and its sender, words, picture
 * and warning always come from one answer: from two, the server could pick a different event for each.
 * An edit has its own answer, and counts only if it's by the same person and about that original.
 */
export const createReplies = (core: ChatCore, {isEncrypted, isLoaded, read}: {
  isEncrypted: (roomId: string) => boolean
  isLoaded: (roomId: string, eventId: string) => boolean
  read: (roomId: string, item: TimelineItemView) => OwnMessage | null
}) => {
  const {timeline, members} = core.engine.rpc
  /** Originals that aren't among the loaded messages. By room as well, so a reply can't be made to quote another room. */
  const lookedUp = new Map<string, Original>()
  /** Those that are an edit themselves. Its words can be of a message that was deleted since, or edited again. */
  const areEdits = new Set<string>()
  /** Those that are gone only for want of a key, which can still come. */
  const locked = new Set<string>()
  const keyOf = (roomId: string, eventId: string) => `${roomId} ${eventId}`

  const ofLoaded = (roomId: string, item: TimelineItemView): Original => {
    const message = read(roomId, item)
    if (!message || message.kind === 'undecryptable' || message.kind === 'unsupported') return GONE
    return {state: 'known', senderName: message.senderName, text: inWords(message), picture: quotedPicture(roomId, message), trustIssue: toTrustIssue(item.shield)}
  }

  const nameIn = async (roomId: string, id: string): Promise<string> => {
    const people = await members.list({room_id: roomId, memberships: ['join']}).catch(() => [])
    return tellApart(people.map(({user_id, display_name}) => ({id: user_id, name: display_name}))).get(id) ?? id
  }

  /** `foundEdit` hears of its latest edit before that has been fetched. */
  const lookUp = async (roomId: string, eventId: string, foundEdit: (editId: string) => void): Promise<{original: Original; editId: string | null; isLocked: boolean}> => {
    const fetch = (id: string) => timeline.eventSource({room_id: roomId, event_id: id, include_original: false})
    const found = await fetch(eventId).catch(error => {
      if (isRefused(error)) return null // also when it's from before this person joined
      throw error
    })
    const said = found && readSource(found.source)
    if (!said) return {original: GONE, editId: null, isLocked: isLocked(found)}
    const source = parse(found.source)
    if (relationOf(source)?.rel_type === 'm.replace') areEdits.add(keyOf(roomId, eventId))
    const editId = editOf(source)
    if (editId !== null) foundEdit(editId)
    const [senderName, edit] = await Promise.all([nameIn(roomId, said.sender), editId === null ? null : fetch(editId)])
    const edited = edit && newVersion(found, edit)
    const trustIssue = severest([trustIssueOfSource(found), edited && trustIssueOfSource(edit!)])
    const {type, content} = edited?.source ?? source
    // If in doubt, it's hidden: an edit that can't be read yet may say so, and the engine may refuse one that takes it back.
    const picture = isLocked(edit) ? null : pictureInEvent(roomId, type, content, isHidden(content) || isHidden(source.content))
    return {original: {state: 'known', senderName, text: edited?.text ?? said.text, picture, trustIssue}, editId, isLocked: isLocked(edit)}
  }

  /** The edit whose words are shown for each, and one that's being fetched. Deleting it brings the words before it back. */
  const editIds = new Map<string, ReadonlySet<string>>()
  /** How often something of each was deleted. */
  const deletions = new Map<string, number>()
  /** One at a time for each. */
  const looking = new Map<string, Promise<void>>()
  const inTurn = atMost(AT_ONCE)
  const waiting = new Set<ReturnType<typeof setTimeout>>()
  core.onDispose(() => waiting.forEach(clearTimeout))
  const look = (roomId: string, eventId: string, tries = 0): Promise<void> => {
    const key = keyOf(roomId, eventId)
    const work = async () => {
      const before = deletions.get(key)
      const {original, editId, isLocked: mayOpen} = await inTime(lookUp(roomId, eventId, id => editIds.set(key, new Set(editIds.get(key)).add(id))))
      if (deletions.get(key) !== before) return // it may still have the words
      if (mayOpen && tries < KEY_COMES_WITHIN_MS.length) {
        const timer = setTimeout(() => {
          waiting.delete(timer)
          look(roomId, eventId, tries + 1).catch(error => console.warn('A quote may be out of date', error))
        }, KEY_COMES_WITHIN_MS[tries])
        waiting.add(timer)
        if (original === GONE) return // that isn't certain yet
      }
      lookedUp.set(key, original)
      if (mayOpen && original === GONE) locked.add(key)
      else locked.delete(key)
      editIds.set(key, new Set(editId === null ? [] : [editId]))
      await core.changed(roomId)
    }
    const done = looking.get(key) ?? inTurn(work).finally(() => looking.delete(key))
    looking.set(key, done)
    return done
  }
  /** Of a message that isn't loaded, the engine passes on only the event that changes it. Also for those that are loaded, because
   *  that can end. */
  core.onDispose(core.engine.onEvent(event => {
    if (event.type !== 'timeline_aggregations') return
    const changed = new Set(event.items.map(changedBy))
    const deleted = new Set(event.items.filter(({content}) => content.kind === 'hidden_event' && content.event_type === 'm.room.redaction').map(changedBy))
    for (const key of new Set([...lookedUp.keys(), ...looking.keys()])) {
      const [roomId, eventId] = key.split(' ')
      const those = [eventId, ...editIds.get(key) ?? []]
      if (!those.some(id => changed.has(id))) continue
      if (those.some(id => deleted.has(id))) {
        // At once, because looking can fail.
        lookedUp.set(key, deleted.has(eventId) ? GONE : UNKNOWN)
        deletions.set(key, (deletions.get(key) ?? 0) + 1)
        void core.changed(roomId)
      }
      // An answer under way may not know of it yet.
      Promise.resolve(looking.get(key)).catch(() => {}).then(() => look(roomId, eventId)).catch(error => {
        console.warn('A quote may be out of date', error)
        // The words may stay, but the edit may have hidden the picture.
        const known = lookedUp.get(key)
        if (!known?.picture) return
        lookedUp.set(key, {...known, picture: null})
        void core.changed(roomId)
      })
    }
  }))

  /** Neither what's loaded, nor what turned out to be gone for good. */
  const isWorthALook = (roomId: string, id: string) => !isLoaded(roomId, id) && (lookedUp.get(keyOf(roomId, id)) !== GONE || locked.has(keyOf(roomId, id)))

  /** One by its id alone. */
  const load = async (roomId: string, id: string): Promise<void> => { if (isWorthALook(roomId, id)) await look(roomId, id) }

  const api: ChatApi['replies'] = {
    canReply: message => !isClosed(core, message.roomId) && message.status === 'sent' && message.kind !== 'deleted',
    load: async ({roomId, replyTo, linked}) => {
      const quotes = replyTo ? [replyTo, ...linked] : linked
      await Promise.all(quotes.map(({id}) => load(roomId, id)))
    },
  }
  type Loaded = ReadonlyMap<string | null, TimelineItemView>
  const quoteOf = (roomId: string, id: string, loaded: Loaded): Quote => {
    const original = loaded.get(id)
    const quote = original ? ofLoaded(roomId, original) : lookedUp.get(keyOf(roomId, id)) ?? UNKNOWN
    // Where nothing is encrypted, saying so about each message would mean nothing.
    return {id, ...quote, trustIssue: isEncrypted(roomId) ? quote.trustIssue : null}
  }
  return {
    api,
    load,
    quoteIn: (roomId: string, item: TimelineItemView, loaded: Loaded): Quote | null => {
      const id = item.in_reply_to?.event_id
      return id ? quoteOf(roomId, id, loaded) : null
    },
    /** One by its id alone. */
    quote: (roomId: string, id: string, loaded: Loaded): Quote => (areEdits.has(keyOf(roomId, id)) ? {id, ...GONE} : quoteOf(roomId, id, loaded)),
    /** Looks up those again that aren't loaded and were looked up before, for when that may have another answer. */
    lookAgain: (roomId: string, ids: readonly string[]) => {
      for (const id of ids) if (lookedUp.has(keyOf(roomId, id)) && isWorthALook(roomId, id)) look(roomId, id).catch(error => console.warn('A quote may be out of date', error))
    },
    /** Those it links to. */
    linkedIn: (roomId: string, item: TimelineItemView, loaded: Loaded): readonly Quote[] =>
      linkedOf(roomId, item).filter(id => !areEdits.has(keyOf(roomId, id))).map(id => quoteOf(roomId, id, loaded)),
  }
}
