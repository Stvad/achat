import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Message} from './api'
import {toAttachment} from './attachments'
import {nameOf} from './names'
import {reasonNotSent} from './outbox'
import {LIVE_NAME, placeName} from './places'
import {toReactions} from './reactions'
import {possibleTime} from './time'
import {toTrustIssue} from './trust'

/** Null for what isn't a message, such as someone joining, or is gone. */
const describe = ({row, content}: TimelineItemView): Pick<Message, 'kind' | 'body'> | null => {
  switch (content.kind) {
    case 'message': return {kind: `m.${content.msgtype}`, body: content.body}
    case 'image':
    case 'video':
    case 'audio':
    case 'file': return {kind: `m.${content.kind}`, body: content.filename}
    case 'sticker': return {kind: 'm.sticker', body: content.body}
    case 'location': return {kind: 'm.location', body: placeName(content.body)}
    case 'live_location': return {kind: 'live-location', body: LIVE_NAME}
    case 'gallery': return {kind: 'gallery', body: content.body}
    case 'unable_to_decrypt': return {kind: 'undecryptable', body: ''}
    case 'redacted': return null
    // Saying that something is there beats a gap nobody notices.
    default: return row === 'message' ? {kind: 'unsupported', body: content.kind} : null
  }
}

const statusOf = ({send_state: state}: TimelineItemView): Message['status'] => {
  if (!state) return 'sent'
  return state.status === 'failed' && state.recoverable ? 'waiting' : state.status
}

/** It won't be tried again by itself. */
export const didFail = (item: TimelineItemView) => statusOf(item) === 'failed'

/** The thread a message is a reply in. The one a thread is about can name itself as its root, but isn't. */
export const repliesTo = ({thread_root, event_id}: TimelineItemView) => (thread_root !== event_id && thread_root) || null

/** The thread an event says it's in. Its sender wrote it, so nothing about its shape is certain. */
export const threadInSource = (source: string): string | null => {
  const {content} = JSON.parse(source) as {content?: {'m.relates_to'?: {rel_type?: unknown; event_id?: unknown} | null} | null}
  const relation = content?.['m.relates_to']
  return relation?.rel_type === 'm.thread' && typeof relation.event_id === 'string' ? relation.event_id : null
}

/** It can't be decrypted, and the engine doesn't say whether it's in a thread. */
export const isLocked = ({content, thread_root}: TimelineItemView) => content.kind === 'unable_to_decrypt' && thread_root === null

/** The engine counts items from the start again in every list, and a room and its threads show the same messages. */
export const messageId = ({id}: TimelineItemView, threadId: string | null) => (threadId === null ? id : `${threadId} ${id}`)

/** What a message has only next to others: what it answers, the thread it began, and who has seen it. */
export type FromOthers = Pick<Message, 'replyTo' | 'thread' | 'seenBy'>
export type OwnMessage = Omit<Message, keyof FromOthers>

export const isMessage = (item: TimelineItemView) => item.sender !== null && describe(item) !== null

/** Everything about a message that it says itself. `createAssembler` adds what depends on others.
 *  `shownIn` is the thread it's shown in, null for the room. */
export const toMessage = (item: TimelineItemView, roomId: string, me: string, shownIn: string | null = null, described = describe(item)): OwnMessage | null => {
  const {caption, edited} = item.content as {caption?: string | null; edited?: boolean}
  if (!described || !item.sender) return null
  return {
    ...described, caption: caption ?? null, edited: !!edited, id: messageId(item, shownIn), eventId: item.event_id, roomId,
    senderId: item.sender,
    senderName: nameOf(item.sender, item.sender_name, item.sender_name_ambiguous),
    mine: item.is_own,
    sentAt: possibleTime(item.timestamp),
    reactions: toReactions(item, me),
    threadId: shownIn ?? repliesTo(item),
    status: statusOf(item),
    notSentBecause: reasonNotSent(item),
    highlighted: item.mention === 'loud',
    trustIssue: toTrustIssue(item.shield),
    attachment: toAttachment(item.content, item.send_state),
    content: item.content,
  }
}

/** Stands for a deleted message that a thread is about. Without it, nothing would lead to the thread. */
export const toDeleted = (item: TimelineItemView, roomId: string, me: string, shownIn: string | null = null): OwnMessage | null =>
  item.content.kind === 'redacted' ? toMessage(item, roomId, me, shownIn, {kind: 'deleted', body: ''}) : null
