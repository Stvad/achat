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

/** Said in passing by a program in a thread (`m.notice`), such as each step of what @Claude does. Nobody has to have read it. */
export const isInPassing = (item: TimelineItemView) => !item.is_own && item.content.kind === 'message' && item.content.msgtype === 'notice' && repliesTo(item) !== null

/** It can't be decrypted, and the engine doesn't say whether it's in a thread. */
export const isLocked = ({content, thread_root}: TimelineItemView) => content.kind === 'unable_to_decrypt' && thread_root === null

/** The engine counts items from the start again in every list, and a room and its threads show the same messages. */
export const messageId = ({id}: TimelineItemView, threadId: string | null) => (threadId === null ? id : `${threadId} ${id}`)

/** Also one's own, and outside of threads: an extension can answer by itself. Nobody has to have read anything for that. */
export const isByProgram = ({content}: TimelineItemView) => content.kind === 'message' && content.msgtype === 'notice'

/** What a message has only next to others, or once it was looked up: what it answers or links to, the previews it brought, the thread it began, and who has read it. */
export type FromOthers = Pick<Message, 'replyTo' | 'linked' | 'linkPreviews' | 'thread' | 'seenBy' | 'read' | 'isChanging'>
export type OwnMessage = Omit<Message, keyof FromOthers>
/** For a list of messages apart from their conversation. */
export const alone = (own: OwnMessage): Message => ({...own, replyTo: null, linked: [], linkPreviews: [], thread: null, seenBy: [], read: null, isChanging: false})

/** With a `send_state`, it hasn't come back from the server, and its time is this device's. */
export const hasArrived = (item: TimelineItemView) => item.event_id !== null && !item.send_state

export const isMessage = (item: TimelineItemView) => item.sender !== null && describe(item) !== null

/** Everything about a message that it says itself. `createAssembler` adds what depends on others.
 *  `shownIn` is the thread it's shown in, null for the room. */
export const toMessage = (item: TimelineItemView, roomId: string, me: string, shownIn: string | null = null, described = describe(item)): OwnMessage | null => {
  const {caption, edited} = item.content as {caption?: string | null; edited?: boolean}
  if (!described || !item.sender) return null
  return {
    ...described, caption: caption ?? null, edited: !!edited, id: messageId(item, shownIn), eventId: item.event_id, transactionId: item.transaction_id, roomId,
    senderId: item.sender,
    senderName: nameOf(item.sender, item.sender_name, item.sender_name_ambiguous),
    senderPicture: item.sender_avatar ?? null,
    mine: item.is_own,
    sentAt: possibleTime(item.timestamp),
    reactions: toReactions(item, me),
    threadId: shownIn ?? repliesTo(item),
    status: statusOf(item),
    notSentBecause: reasonNotSent(item),
    highlighted: item.mention === 'loud',
    trustIssue: toTrustIssue(item.shield),
    attachment: toAttachment(item.content),
    content: item.content,
  }
}

/** Stands for a deleted message that a thread is about. Without it, nothing would lead to the thread. */
export const toDeleted = (item: TimelineItemView, roomId: string, me: string, shownIn: string | null = null): OwnMessage | null =>
  item.content.kind === 'redacted' ? toMessage(item, roomId, me, shownIn, {kind: 'deleted', body: ''}) : null
