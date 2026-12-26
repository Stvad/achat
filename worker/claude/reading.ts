// The room for the owner's own Claude sessions to read. They get what people see there, and can do nothing.
import {threadOf, type Desk} from './desk'
import {fields, type MatrixEvent} from './matrix'
import {MAX_TEXT, pictureOf, seenText, textOf, withoutInvisible} from './request'
import {RESULT} from './results'
import type {Role, Settings} from './settings'

interface Writer {
  sender: string
  role: Role | 'claude' | 'member'
}
export interface Message extends Writer {
  id: string
  /** By the clock of the sender's homeserver, so it can be anything. */
  at: number
  edited: number | null
  /** Matrix's `msgtype`: a picture is an `m.image`. */
  kind: string
  /** Empty for a picture without a caption. */
  text: string
  /** Apps may show something else than `text`, or more. */
  unsure?: true
  /** The first message of the thread it's in, or itself. */
  thread: string
  /** The pull requests that thread is about. For an older result, which a newer one has replaced, only the
   *  result itself has it, and not what was written in its thread. */
  pulls: number[]
  answers: string | null
}
export interface Page {
  /** The newest last. */
  messages: Message[]
  /** Those put on while this page was written, so `to` can be on an older one. */
  reactions: (Writer & {to: string; key: string})[]
  /** The latest time of anything by the owner or Claude. Others' servers could claim an old time, to have
   *  who reads stop too early. Null if there's nothing by them: that says nothing. */
  newest: number | null
  /** Where the page before this one begins. Null if this is the first. */
  older: string | null
}

/** The same as `scripts/cloud-hook.mjs` lets a session have. */
const MAX_PICTURE = 50 * 1024 * 1024
const FILES = ['m.image', 'm.video', 'm.audio', 'm.file']

const writerOf = ({sender}: MatrixEvent, {claude, people}: Settings): Writer => ({sender, role: sender === claude ? 'claude' : people.get(sender) ?? 'member'})

const toMessage = (event: MatrixEvent, settings: Settings, pulls: Map<string, number[]>): Message | null => {
  const {content} = event
  const {rel_type: relation, is_falling_back: isFallback, 'm.in_reply_to': answered} = fields(content['m.relates_to'])
  // Deleted, or an edit, which its message has already.
  if (event.type !== 'm.room.message' || typeof content.msgtype !== 'string' || relation === 'm.replace') return null
  const text = textOf(content)
  const seen = event.sender === settings.claude ? text : seenText(content, settings.claude)
  const isWhole = seen !== null && seen.length < MAX_TEXT && (seen !== '' || FILES.includes(content.msgtype))
  const {event_id: answers} = fields(answered)
  const thread = threadOf(event)
  const {pull} = event.sender === settings.claude ? fields(event.original[RESULT]) : {}
  const ownPull = typeof pull === 'number' ? [pull] : []
  return {
    id: event.id, at: event.sentAt, edited: event.editedAt, ...writerOf(event, settings), kind: content.msgtype, text: seen ?? text, ...(!isWhole && {unsure: true}),
    thread, pulls: pulls.get(thread) ?? ownPull, answers: typeof answers === 'string' && !(relation === 'm.thread' && isFallback === true) ? answers : null,
  }
}

const toReaction = (event: MatrixEvent, settings: Settings): Page['reactions'][number] | null => {
  const {rel_type: relation, event_id: to, key} = fields(event.content['m.relates_to'])
  if (event.type !== 'm.reaction' || relation !== 'm.annotation' || typeof to !== 'string' || typeof key !== 'string') return null
  return {to, key: withoutInvisible(key), ...writerOf(event, settings)}
}

export const readRoom = async ({matrix, settings, proposals}: Desk, from: string | null): Promise<Page> => {
  const [{events, older}, pulls] = await Promise.all([matrix.messages(from), proposals.byThread()])
  const inOrder = events.reverse()
  const times = events.filter(event => ['owner', 'claude'].includes(writerOf(event, settings).role)).map(({sentAt}) => sentAt)
  return {
    messages: inOrder.map(event => toMessage(event, settings, pulls)).filter(message => message !== null),
    reactions: inOrder.map(event => toReaction(event, settings)).filter(reaction => reaction !== null),
    newest: times.length ? Math.max(...times) : null,
    older,
  }
}

/** Passes a file on until it gets too large. The server that has it may not say how large it is, or lie. */
const cutOff = (most: number) => {
  let size = 0
  return new TransformStream<Uint8Array, Uint8Array>({
    transform: (chunk, controller) => {
      size += chunk.length
      if (size > most) controller.error(new Error('That picture is too large'))
      else controller.enqueue(chunk)
    },
  })
}

/** The picture in a message, or null if there's none that we can get. */
export const readPicture = async ({matrix}: Desk, id: string): Promise<ReadableStream | null> => {
  const event = id.startsWith('$') ? await matrix.event(id) : null
  const url = event?.type === 'm.room.message' ? pictureOf(event.content) : null
  const file = url && await matrix.download(url)
  return file ? file.pipeThrough(cutOff(MAX_PICTURE)) : null
}
