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
  const own = typeof html === 'string' ? html.replace(/<mx-reply>[^]*?(<\/mx-reply>|$)/gi, '') : '' // without the answered message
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
const letters = (text: string) => text.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '')

const TAG = /<(\/?)([a-z][a-z0-9]*)((?:\s+[a-z-]+="[^"<>]*")*)\s*\/?>/gi
const PLAIN_TAGS = new Set('p br hr strong b em i u s del sup sub code pre ul ol li blockquote a h1 h2 h3 h4 h5 h6 span'.split(' '))
const WEB_ADDRESS = /^https?:\/\/[^\s"<>()]{1,500}$/
const isPlainAttribute = (tag: string, name: string, value: string) =>
  (tag === 'a' && name === 'href' && WEB_ADDRESS.test(value)) || (tag === 'code' && name === 'class' && /^language-[\w+-]{1,20}$/.test(value)) || (tag === 'ol' && name === 'start' && /^\d{1,6}$/.test(value))

/** The text and links of formatting that hides nothing, or null if there's anything we don't know. */
const plainFormatting = (html: string): {shown: string; links: string[]} | null => {
  const links: string[] = []
  let isPlain = true
  const shown = html.replace(TAG, (_, _end, name: string, attributes: string) => {
    const tag = name.toLowerCase()
    isPlain &&= PLAIN_TAGS.has(tag)
    for (const [, attribute, raw] of attributes.matchAll(/([a-z-]+)="([^"]*)"/gi)) {
      const value = decode(raw)
      isPlain &&= isPlainAttribute(tag, attribute.toLowerCase(), value)
      if (tag === 'a') links.push(value)
    }
    return ''
  })
  // What's left of a tag wasn't a tag we understand.
  return isPlain && !/[<>]/.test(shown) ? {shown: decode(shown), links} : null
}

/** Whether every app shows the text that we pass on. A message can carry a second, formatted version,
 *  which most apps show instead, and that one can say something else or hide a part. Only marks for
 *  formatting may differ. */
export const showsItsText = (content: Fields): boolean => {
  if (!('formatted_body' in content)) return true
  if (typeof content.formatted_body !== 'string') return false
  // An answer may begin with a copy of the answered message, which apps leave out. It's checked as
  // well, because an odd tag in there could make them leave out more.
  const [copy, answered] = (isAnswer(content) && /^\s*<mx-reply>([^]*?)<\/mx-reply>/i.exec(content.formatted_body)) || ['', '']
  const own = plainFormatting(content.formatted_body.slice(copy.length))
  if (!own || !plainFormatting(answered)) return false
  const text = own.links.reduce((rest, address) => rest.replace(`](${address})`, ']'), textOf(content))
    .replace(/^\s*\d+[.)]\s/gm, '').replace(/^\s*```\w+$/gm, '')
  return letters(text) === letters(own.shown)
}

/** What the session gets to read. Without the addresses behind words: people don't see them, whole
 *  sentences fit in there, and the session isn't to follow them anyway. */
export const readable = (content: Fields): string => textOf(content).replace(/\]\([^()\s]+\)/g, '](…)')

export interface Request {
  text: string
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
    text: readable(content),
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
