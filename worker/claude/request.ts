// Reading what people write in the group chat. All of it is untrusted.
import {fields, type Fields, type MatrixEvent} from './matrix'

const MAX_TEXT = 8000
const TYPED = /(?<![\w.+-])@claude(?!\w|[.-]\w)/i

/** The new words of a message, without the copy of an answered message that older clients put before them. */
export const textOf = ({body, ...content}: Fields): string => {
  const text = typeof body === 'string' ? body : ''
  const isReply = 'm.in_reply_to' in fields(content['m.relates_to'])
  return (isReply ? text.replace(/^(> .*\n)+\n?/, '') : text).trim().slice(0, MAX_TEXT)
}

const linksTo = (html: unknown, userId: string) => {
  const own = typeof html === 'string' ? html.replace(/<mx-reply>[^]*?(<\/mx-reply>|$)/gi, '') : '' // without the answered message
  return [userId, encodeURIComponent(userId)].some(id => own.includes(`https://matrix.to/#/${id}"`))
}

/** Whether the message is addressed to Claude by hand. `m.mentions` alone isn't enough: clients also put
 *  the person there whose message is being answered, so "thanks!" would start a session. */
const addresses = (content: Fields, claude: string) => TYPED.test(textOf(content)) || linksTo(content.formatted_body, claude)

export interface Request {
  text: string
  /** The first message of the thread it was written in, or itself: answers go to that thread. */
  thread: string
  /** Messages it refers to, which the asker may expect Claude to have read. */
  refersTo: string[]
}

export const parseRequest = ({id, type, content}: MatrixEvent, claude: string): Request | null => {
  const {rel_type: relation, event_id: related, is_falling_back: isFallback, 'm.in_reply_to': answered} = fields(content['m.relates_to'])
  if (type !== 'm.room.message' || !(content.msgtype === 'm.text' || content.msgtype === 'm.image')) return null
  // An edit is a message of its own, so a corrected typo would ask again. And a message that relates
  // to another in any way but a thread can't have a thread to answer in.
  if ((relation !== undefined && relation !== 'm.thread') || !addresses(content, claude)) return null
  const root = relation === 'm.thread' && typeof related === 'string' ? related : null
  const {event_id: answeredId} = fields(answered)
  const reply = typeof answeredId === 'string' && !(root && isFallback === true) ? answeredId : null
  return {
    text: textOf(content),
    thread: root ?? id,
    refersTo: [...new Set([root, reply].filter(other => other !== null))],
  }
}

/** The message that a ✅ was put on. */
export const parseApproval = ({type, content}: MatrixEvent): string | null => {
  const {rel_type: relation, event_id: related, key} = fields(content['m.relates_to'])
  const isCheckMark = typeof key === 'string' && key.replace('\uFE0F', '') === '✅'
  return type === 'm.reaction' && relation === 'm.annotation' && isCheckMark && typeof related === 'string' ? related : null
}
