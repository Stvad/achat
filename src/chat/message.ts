import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Message} from './api'
import {reasonNotSent} from './outbox'
import {toReactions} from './reactions'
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
    case 'location': return {kind: 'm.location', body: content.body}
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

/** The message a thread is about names itself as its root. */
const isInThread = ({thread_root, event_id}: TimelineItemView) => !!thread_root && thread_root !== event_id

/** Anyone can take any name, so where two people could be mixed up, the id tells them apart. */
export const nameOf = (id: string, name: string | null, ambiguous: boolean) => (!name ? id : ambiguous ? `${name} (${id})` : name)

/** What a message has only next to others: its name in the list, what it answers, who has seen it. */
export type FromOthers = Pick<Message, 'id' | 'replyTo' | 'seenBy'>
export type OwnMessage = Omit<Message, keyof FromOthers>

export const isMessage = (item: TimelineItemView) => item.sender !== null && describe(item) !== null

/** Everything about a message that it says itself. `createAssembler` adds what depends on others. */
export const toMessage = (item: TimelineItemView, roomId: string, me: string): OwnMessage | null => {
  const described = describe(item)
  const {caption, edited} = item.content as {caption?: string | null; edited?: boolean}
  if (!described || !item.sender) return null
  return {
    ...described, caption: caption ?? null, edited: !!edited, eventId: item.event_id, roomId,
    senderId: item.sender,
    senderName: nameOf(item.sender, item.sender_name, item.sender_name_ambiguous),
    mine: item.is_own,
    sentAt: item.timestamp,
    reactions: toReactions(item, me),
    inThread: isInThread(item),
    status: statusOf(item),
    notSentBecause: reasonNotSent(item),
    trustIssue: toTrustIssue(item.shield),
    content: item.content,
  }
}
