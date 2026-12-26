import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, OutgoingText, Quote} from './api'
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

/** What an event says when it's looked up by itself. The sender wrote it, so nothing about its shape is certain. */
export const readSource = (source: string): {sender: string; text: string} | null => {
  const {type, sender, content} = JSON.parse(source) as {type?: unknown; sender?: unknown; content?: {msgtype?: unknown; body?: unknown; 'm.relates_to'?: {'m.in_reply_to'?: unknown}} | null}
  if (typeof sender !== 'string') return null
  if (typeof type === 'string' && LIVE_LOCATION.test(type)) return {sender, text: LIVE_NAME}
  if (typeof content?.body !== 'string') return null
  if (content.msgtype === 'm.location') return {sender, text: placeName(content.body)}
  return {sender, text: content['m.relates_to']?.['m.in_reply_to'] ? withoutFallback(content.body) : content.body}
}

/**
 * What messages answer.
 *
 * Which message one answers is not encrypted, so a dishonest server can put any message there,
 * one it made up included. So a quote carries the original's own warning, and its sender, words
 * and warning always come from one answer: from two, the server could pick a different event for each.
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
    const found = await timeline.eventSource({room_id: roomId, event_id: eventId, include_original: true})
    const said = readSource(found.source)
    if (!said) return GONE
    return {state: 'known', senderName: await nameIn(roomId, said.sender), text: said.text, trustIssue: trustIssueOfSource(found)}
  }

  const api: ChatApi['replies'] = {
    canReply: message => message.status === 'sent',
    load: async ({roomId, replyTo}) => {
      if (!replyTo || isLoaded(roomId, replyTo.id)) return
      lookedUp.set(keyOf(roomId, replyTo.id), await lookUp(roomId, replyTo.id))
      await core.changed(roomId)
    },
  }
  return {
    api,
    /** `shownIn` is the thread it's shown in, null for the room. There, what the thread is about goes without saying. */
    quoteIn: (roomId: string, item: TimelineItemView, loaded: ReadonlyMap<string | null, TimelineItemView>, shownIn: string | null = null): Quote | null => {
      const id = item.in_reply_to?.event_id ?? (shownIn === null ? item.thread_root : null)
      if (!id || id === item.event_id) return null
      const original = loaded.get(id)
      const quote = original ? ofLoaded(roomId, original) : lookedUp.get(keyOf(roomId, id)) ?? UNKNOWN
      // Where nothing is encrypted, saying so about each message would mean nothing.
      return {id, ...quote, trustIssue: isEncrypted(roomId) ? quote.trustIssue : null}
    },
  }
}
