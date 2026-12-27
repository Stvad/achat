import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, OutgoingText, Quote, TrustIssue} from './api'
import {eventIdOf, type ChatCore} from './core'
import {tellApart} from './lookalike'
import type {OwnMessage} from './message'
import {LIVE_NAME, placeName} from './places'
import {toTrustIssue, trustIssueOfSource} from './trust'

type Original = Omit<Quote, 'id'>

const UNKNOWN: Original = {state: 'unknown', senderName: null, text: '', trustIssue: null}
const GONE: Original = {...UNKNOWN, state: 'gone'}

/** Older clients put the words a reply answers in front of it, as lines starting with `>`. */
const withoutFallback = (body: string) => body.replace(/^(> .*\n)+\n?/, '')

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
type Content = Unknown<'msgtype' | 'body' | 'm.new_content' | 'm.relates_to'>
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

const wordsOf = ({type, content}: Source): string | null => {
  if (typeof type === 'string' && LIVE_LOCATION.test(type)) return LIVE_NAME
  if (typeof content?.body !== 'string') return null
  return content.msgtype === 'm.location' ? placeName(content.body) : content.body
}
type Relation = Unknown<'rel_type' | 'event_id' | 'm.in_reply_to'>
const relationOf = ({content}: Source) => content?.['m.relates_to'] as Relation

export const readSource = (source: string): {sender: string; text: string} | null => {
  const event = parse(source)
  const text = wordsOf(event)
  if (typeof event.sender !== 'string' || text === null) return null
  return {sender: event.sender, text: relationOf(event)?.['m.in_reply_to'] ? withoutFallback(text) : text}
}

/** Its latest edit, as the server says. Null without one. */
const editOf = (original: Source): string | null => {
  const relations = original.unsigned?.['m.relations'] as Unknown<'m.replace'>
  const id = (relations?.['m.replace'] as Unknown<'event_id'>)?.event_id
  return typeof id === 'string' ? id : null
}

type Found = Awaited<ReturnType<ChatCore['engine']['rpc']['timeline']['eventSource']>>

/** The new words, if that is an edit of the original. The same rules as the engine has for loaded messages
 *  (`check_validity_of_replacement_events`): the server says which event it is, so it could be any. */
const editedWords = (original: Found, edit: Found): string | null => {
  const [before, after] = [parse(original.source), parse(edit.source)]
  const about = relationOf(after)
  const isEdit = about?.rel_type === 'm.replace' && about.event_id === before.event_id && relationOf(before)?.rel_type !== 'm.replace'
    && after.sender === before.sender && after.type === before.type && after.state_key === undefined && before.state_key === undefined
    && (edit.encrypted || !original.encrypted)
  return isEdit ? wordsOf({type: after.type, content: after.content?.['m.new_content'] as Content}) : null
}

const SEVEREST = ['warning', 'note', 'sign'] as const
const severest = (issues: readonly (TrustIssue | null)[]): TrustIssue | null =>
  SEVEREST.map(level => issues.find(issue => issue?.level === level)).find(Boolean) ?? null

/**
 * What messages answer.
 *
 * Which message one answers is not encrypted, so a dishonest server can put any message there,
 * one it made up included. So a quote carries the original's own warning, and its sender, words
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
  const keyOf = (roomId: string, eventId: string) => `${roomId} ${eventId}`

  const ofLoaded = (roomId: string, item: TimelineItemView): Original => {
    const message = read(roomId, item)
    if (!message || message.kind === 'undecryptable' || message.kind === 'unsupported') return GONE
    return {state: 'known', senderName: message.senderName, text: message.caption ?? message.body, trustIssue: toTrustIssue(item.shield)}
  }

  const nameIn = async (roomId: string, id: string): Promise<string> => {
    const people = await members.list({room_id: roomId, memberships: ['join']}).catch(() => [])
    return tellApart(people.map(({user_id, display_name}) => ({id: user_id, name: display_name}))).get(id) ?? id
  }

  const lookUp = async (roomId: string, eventId: string): Promise<Original> => {
    const fetch = (id: string) => timeline.eventSource({room_id: roomId, event_id: id, include_original: true})
    const found = await fetch(eventId)
    const said = readSource(found.source)
    if (!said) return GONE
    const editId = editOf(parse(found.source))
    const [senderName, edit] = await Promise.all([nameIn(roomId, said.sender), editId === null ? null : fetch(editId)])
    const edited = edit && editedWords(found, edit)
    return {
      state: 'known', senderName, text: edited ?? said.text,
      trustIssue: severest([trustIssueOfSource(found), edited === null ? null : trustIssueOfSource(edit!)]),
    }
  }

  const api: ChatApi['replies'] = {
    canReply: message => message.status === 'sent' && message.kind !== 'deleted',
    load: async ({roomId, replyTo}) => {
      if (!replyTo || isLoaded(roomId, replyTo.id)) return
      lookedUp.set(keyOf(roomId, replyTo.id), await lookUp(roomId, replyTo.id))
      await core.changed(roomId)
    },
  }
  return {
    api,
    quoteIn: (roomId: string, item: TimelineItemView, loaded: ReadonlyMap<string | null, TimelineItemView>): Quote | null => {
      const id = item.in_reply_to?.event_id
      if (!id) return null
      const original = loaded.get(id)
      const quote = original ? ofLoaded(roomId, original) : lookedUp.get(keyOf(roomId, id)) ?? UNKNOWN
      // Where nothing is encrypted, saying so about each message would mean nothing.
      return {id, ...quote, trustIssue: isEncrypted(roomId) ? quote.trustIssue : null}
    },
  }
}
