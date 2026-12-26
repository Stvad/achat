// Reading what people write in the group chat. All of it is untrusted.
import {fields, type Fields, type MatrixEvent} from './matrix'

const MAX_TEXT = 8000
const TYPED = /(?<![\w.+-])@claude(?!\w|[.-]\w)/i

// Characters that nothing shows. Whole sentences can be written in some of them.
const INVISIBLE = /[^\P{C}\n\t]|[\u{FE00}-\u{FE0E}\u{E0100}-\u{E01EF}\u{115F}\u{1160}\u{3164}\u{FFA0}]/gu

/** The part of a message that apps show as text. For a picture or a file that's its caption: without
 *  one, `body` is only the file's name, which many don't show. Nothing for kinds we don't know. */
const shownBody = ({msgtype, body, filename}: Fields): string => {
  if (typeof body !== 'string') return ''
  if (['m.text', 'm.notice', 'm.emote'].includes(String(msgtype))) return body
  return ['m.image', 'm.file', 'm.audio', 'm.video'].includes(String(msgtype)) && typeof filename === 'string' && filename !== body ? body : ''
}

/** The new words of a message, without the copy of an answered message that older clients put before them. */
export const textOf = (content: Fields): string => {
  const text = shownBody(content).replace(INVISIBLE, '')
  return (isAnswer(content) ? text.replace(/^(> .*\n)+\n?/, '') : text).trim().slice(0, MAX_TEXT)
}

const isAnswer = (content: Fields) => 'm.in_reply_to' in fields(content['m.relates_to'])

const linksTo = (html: unknown, userId: string) => {
  const own = typeof html === 'string' ? html.replace(/<mx-reply>[^]*?(<\/mx-reply>|$)/gi, '') : '' // a copied message may mention Claude
  return [userId, encodeURIComponent(userId)].some(id => own.includes(`https://matrix.to/#/${id}"`))
}

/** Whether the message is addressed to Claude by hand. `m.mentions` alone isn't enough: clients also put
 *  the person there whose message is being answered, so "thanks!" would start a session. */
const addresses = (content: Fields, claude: string) => TYPED.test(textOf(content)) || linksTo(content.formatted_body, claude)

const ENTITIES: Record<string, string> = {lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: ' '}
const decode = (html: string) => html.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w+));/gi, (all, decimal, hex, name) => {
  const code = decimal ? Number(decimal) : hex ? parseInt(hex, 16) : null
  return code === null ? ENTITIES[name] ?? all : code <= 0x10FFFF ? String.fromCodePoint(code) : all
})
const TAG = /<(\/?)([a-z][a-z0-9]*)((?:\s+[a-z-]+="[^"<>]*")*)\s*\/?>/gi
// Not `s` and `del`: without its line, crossed-out text says the opposite.
const INLINE = new Set('strong b em i u sup sub code a span'.split(' '))
const BLOCK = new Set('p br hr pre ul ol li blockquote h1 h2 h3 h4 h5 h6'.split(' '))
/** Not `data-mx-spoiler`, colours and the like, which hide things. */
const ATTRIBUTES: Record<string, string> = {a: 'href', code: 'class', ol: 'start'}

// Only with plain text in it. Whatever else is in one is looked at like the rest, and refused.
const MENTION = /<a\s+href="([^"<>]*)"\s*>[^<>]*<\/a\s*>/gi
const isMention = (address: string) => /^\s*(https?:\/\/(www\.)?matrix\.to\/|matrix:)/i.test(decode(address))
/** An ordinary address, all of which we can read: browsers know more ways to write a character. */
const isPlainLink = (address: string) => /^https?:\/\//i.test(decode(address)) && !/&(?!amp;|#\d{1,7};|#x[0-9a-f]{1,6};)/i.test(address) && !isMention(address)

/** What apps display of a formatted message, or null if that may depend on the app. */
const display = (html: string): string | null => {
  let isKnown = true
  // Apps put a name there that they know, and not what the message says.
  const text = html.replace(MENTION, (link, address: string) => (isMention(address) ? '(a mention)' : link)).replace(TAG, (_, end, name: string, attributes: string) => {
    const tag = name.toLowerCase()
    isKnown &&= (INLINE.has(tag) || BLOCK.has(tag)) && [...attributes.matchAll(/([a-z-]+)=/gi)].every(([, attribute]) => attribute.toLowerCase() === ATTRIBUTES[tag])
      && (tag !== 'a' || !!end || isPlainLink(/href="([^"]*)/i.exec(attributes)?.[1] ?? ''))
    if (tag === 'blockquote') return end ? '”\n' : '\n“'
    return INLINE.has(tag) ? '' : tag === 'li' && !end ? '\n- ' : '\n'
  })
  // What's left of a tag wasn't a tag we understand.
  return isKnown && !/[<>]/.test(text) ? decode(text).replace(/\n\s*\n/g, '\n') : null
}

/** The text of a message as people see it, which is all that the session gets to read. A message can
 *  carry a second, formatted version, which apps display instead of the first. Null if we can't be
 *  sure what they display. */
export const seenText = (content: Fields): string | null => {
  const text = textOf(content)
  if (!text || !('formatted_body' in content)) return text
  const {format, formatted_body: html} = content
  if (format !== 'org.matrix.custom.html' || typeof html !== 'string') return null
  return display(html)?.replace(INVISIBLE, '').trim().slice(0, MAX_TEXT) || null
}

export interface Request {
  /** Null if we can't be sure that people see the same. */
  text: string | null
  /** The first message of the thread it was written in, or itself: answers go to that thread. */
  thread: string
  /** Messages it refers to, which the asker may expect Claude to have read. */
  refersTo: string[]
}

export const parseRequest = ({id, type, content}: MatrixEvent, claude: string): Request | null => {
  const {rel_type: relation, event_id: related, is_falling_back: isFallback, 'm.in_reply_to': answered} = fields(content['m.relates_to'])
  if (type !== 'm.room.message' || !['m.text', 'm.image'].includes(String(content.msgtype))) return null
  // An edit is a message of its own, so a corrected typo would ask again. And a message that relates
  // to another in any way but a thread can't have a thread to answer in.
  if ((relation !== undefined && relation !== 'm.thread') || !addresses(content, claude)) return null
  const root = relation === 'm.thread' && typeof related === 'string' ? related : null
  const {event_id: answeredId} = fields(answered)
  const reply = typeof answeredId === 'string' && !(root && isFallback === true) ? answeredId : null
  return {
    text: seenText(content),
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
