// The room for the owner's own Claude sessions to read. They get what people see there, and can do nothing.
import type {Desk} from './desk'
import {fields, type MatrixEvent} from './matrix'
import {seenText, textOf, withoutInvisible} from './request'
import {RESULT} from './results'
import type {Role, Settings} from './settings'

interface Writer {
  sender: string
  role: Role | 'claude' | 'other'
}
export interface Message extends Writer {
  id: string
  at: number
  /** Matrix's `msgtype`: a picture is an `m.image`. */
  kind: string
  /** Empty for a picture without a caption. */
  text: string
  /** Apps may show other words than `text`. */
  unsure?: true
  /** The first message of the thread it's in. */
  thread: string | null
  answers: string | null
  /** If it's Claude's result for a pull request. */
  result?: {pull: number; outcome: string}
}
export interface Page {
  /** The newest last. */
  messages: Message[]
  /** Those put on while this page was written, so `to` can be on an older one. */
  reactions: (Writer & {to: string; key: string})[]
  /** Where the page before this one begins. Null if this is the first. */
  older: string | null
}

const writerOf = ({sender}: MatrixEvent, {claude, people}: Settings): Writer => ({sender, role: sender === claude ? 'claude' : people.get(sender) ?? 'other'})

const toMessage = (event: MatrixEvent, settings: Settings): Message | null => {
  const {id, sentAt: at, content} = event
  const {rel_type: relation, event_id: related, is_falling_back: isFallback, 'm.in_reply_to': answered} = fields(content['m.relates_to'])
  // Deleted, or an edit, which its message has already.
  if (event.type !== 'm.room.message' || typeof content.msgtype !== 'string' || relation === 'm.replace') return null
  const writer = writerOf(event, settings)
  const isClaude = writer.role === 'claude'
  const seen = isClaude ? textOf(content) : seenText(content, settings.claude)
  const thread = relation === 'm.thread' && typeof related === 'string' ? related : null
  const {event_id: answers} = fields(answered)
  const {pull, outcome} = isClaude ? fields(content[RESULT]) : {}
  return {
    id, at, ...writer, kind: content.msgtype, text: seen ?? textOf(content), ...(seen === null && {unsure: true}),
    thread, answers: typeof answers === 'string' && !(thread && isFallback === true) ? answers : null,
    ...(typeof pull === 'number' && {result: {pull, outcome: String(outcome)}}),
  }
}

const toReaction = (event: MatrixEvent, settings: Settings): Page['reactions'][number] | null => {
  const {rel_type: relation, event_id: to, key} = fields(event.content['m.relates_to'])
  if (event.type !== 'm.reaction' || relation !== 'm.annotation' || typeof to !== 'string' || typeof key !== 'string') return null
  return {to, key: withoutInvisible(key), ...writerOf(event, settings)}
}

export const readRoom = async ({matrix, settings}: Desk, from: string | null): Promise<Page> => {
  const {events, older} = await matrix.messages(from)
  const inOrder = events.reverse()
  return {
    messages: inOrder.map(event => toMessage(event, settings)).filter(message => message !== null),
    reactions: inOrder.map(event => toReaction(event, settings)).filter(reaction => reaction !== null),
    older,
  }
}
