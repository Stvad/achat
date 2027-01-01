// Reading what people write in the group chat. All of it is untrusted.
import {IN_FILE, isFileAddress, isHash, MOST_IN_FILE} from '../../shared/codeFile'
import {BLOCK_OF_CODE, CODE_IN_LINE} from '../../shared/markdown'
import {MOST_READ} from '../../shared/workshop'
import {afterName} from './called'
import {fields, type Fields, type MatrixEvent} from './matrix'

const TYPED = /(?<![\w.+-])@claude(?!\w|[.-]\w)/i

// Characters that nothing shows. Whole sentences can be written in some of them.
const INVISIBLE = /[^\P{C}\n\t]|[\u{FE00}-\u{FE0E}\u{E0100}-\u{E01EF}\u{115F}\u{1160}\u{3164}\u{FFA0}]/gu

export const withoutInvisible = (text: string) => text.replace(INVISIBLE, '')

/** The part of a message that apps show as text. For a picture or a file that's its caption: without
 *  one, `body` is only the file's name, which many don't show. Nothing for kinds we don't know. */
const shownBody = ({msgtype, body, filename}: Fields): string => {
  if (typeof body !== 'string') return ''
  if (['m.text', 'm.notice', 'm.emote'].includes(msgtype as string)) return body
  return ['m.image', 'm.file', 'm.audio', 'm.video'].includes(msgtype as string) && typeof filename === 'string' && filename !== body ? body : ''
}

/** Whether it was sent as a voice message, whatever an edit has made of it. */
export const isVoice = ({type, original}: MatrixEvent): boolean =>
  type === 'm.room.message' && original.msgtype === 'm.audio' && typeof original['org.matrix.msc3245.voice'] === 'object'

/** Tells the session that a program wrote these words down, so that some can be wrong. */
export const markSpoken = (event: MatrixEvent, text: string) => (text && isVoice(event) ? `(transcript) ${text}` : text)

/** The new words of a message, without the copy of an answered message that older clients put before them. */
export const textOf = (content: Fields): string => wholeTextOf(content).trim().slice(0, MOST_READ)
/** Of a message of Claude's own: all of it, because its marks and our words around it make it longer than what a session may say. */
export const ownTextOf = (content: Fields): string => wholeTextOf(content).trim()
const wholeTextOf = (content: Fields): string => {
  const text = withoutInvisible(shownBody(content))
  return isAnswer(content) ? text.replace(/^(> .*\n)+\n?/, '') : text
}
const MARKS_OF_BLOCKS = /^[ \t]*`{3}/gm
/** With thousands that nothing closes, looking for their ends would take seconds, and anybody can send that. */
const MOST_MARKS = 100
const hasTooManyMarks = (text: string) => (text.match(MARKS_OF_BLOCKS)?.length ?? 0) > MOST_MARKS
/** The same without what achat shows as code. That isn't said to anybody: it may be an extension that somebody shares,
 *  or how to ask. The rest stays where it is, so that what's cut off is the same. */
const wordsOf = (content: Fields): string => {
  const text = wholeTextOf(content)
  const start = text.length - text.trimStart().length // cut off only now: a block's end is indented like its first line
  const blank = (code: string) => ' '.repeat(code.length)
  return (hasTooManyMarks(text) ? text : text.replace(BLOCK_OF_CODE, blank)).replace(CODE_IN_LINE, blank).slice(start, start + MOST_READ)
}

const isAnswer = (content: Fields) => 'm.in_reply_to' in fields(content['m.relates_to'])

const addressesOf = (userId: string) => [userId, encodeURIComponent(userId)].map(id => `https://matrix.to/#/${id}`)

const linksTo = (html: unknown, userId: string) => {
  const own = typeof html === 'string' ? html.replace(/<mx-reply>[^]*?(<\/mx-reply>|$)/gi, '') : '' // a copied message may mention Claude
  return addressesOf(userId).some(address => own.includes(`${address}"`))
}

/** Whether the message is addressed to Claude by hand. `m.mentions` alone isn't enough: clients also put
 *  the person there whose message is being answered, so "thanks!" would start a session. */
const addresses = (content: Fields, claude: string) => (TYPED.test(textOf(content)) && TYPED.test(wordsOf(content))) || linksTo(content.formatted_body, claude)

const ENTITIES: Record<string, string> = {lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: ' '}
const decode = (html: string) => html.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w+));/gi, (all, decimal, hex, name) => {
  const code = decimal ? Number(decimal) : hex ? parseInt(hex, 16) : null
  return code === null ? ENTITIES[name] ?? all : code <= 0x10FFFF ? String.fromCodePoint(code) : all
})
// Links first, and only with text and plain formatting in them: any other `<a` is refused below.
const LINK_OR_TAG = /<a\s+href="([^"<>]*)"\s*>((?:[^<>]|<\/?(?:strong|b|em|i|u|code)>)*)<\/a\s*>|<(\/?)([a-z][a-z0-9]*)((?:\s+[a-z-]+="[^"<>]*")*)\s*\/?>/gi
// Not `s` and `del`: without its line, crossed-out text says the opposite.
const INLINE = new Set('strong b em i u sup sub code span'.split(' '))
const BLOCK = new Set('p br hr pre ul ol li blockquote h1 h2 h3 h4 h5 h6 table thead tbody tr th td'.split(' '))
/** Not `data-mx-spoiler`, colours and the like, which hide things. */
const ATTRIBUTES: Record<string, string> = {code: 'class', ol: 'start'}

const CELL = /<(t[hd])>(?:[^<>]|<\/?(?:strong|em|code|a)\b[^<>]*>)*<\/\1>/g
const TABLE = /<table><thead><tr>(?:<th>)+<\/tr><\/thead>(?:<tbody>(?:<tr>(?:<td>)+<\/tr>)+<\/tbody>)?<\/table>/g
/** Only as achat writes them. What's in a table but in no cell, apps show before it. */
const hasOddTable = (html: string) => /<\/?t(able|head|body|foot|r|h|d)\b/i.test(html.replace(CELL, '<$1>').replace(TABLE, ''))

/** Whether a link is what apps insert when somebody picks Claude from a list. With other words in it, some
 *  apps show those and some show Claude's name. */
const isOwnMention = (address: string, words: string, claude: string) =>
  addressesOf(claude).includes(address) && ['claude', claude.toLowerCase().slice(1)].includes(words.trim().replace(/^@/, '').toLowerCase())

/** One word, whatever is in it, so that it can't pass for the text after it. */
const readAddress = (address: string) => decode(address).replace(/[\s<>]/g, encodeURIComponent)
  .replaceAll('(', '%28').replaceAll(')', '%29').replaceAll('&', '&amp;') // because `display` decodes it again

/** Whether there's a link or a mention in it, except of Claude. Apps may not show all that it says: the
 *  address is out of sight, and for a person many show a name they know instead of the words. */
export const hasLink = ({formatted_body: html}: Fields, claude: string): boolean =>
  typeof html === 'string' && [...html.matchAll(LINK_OR_TAG)].some(([, address, words]) => address !== undefined && !isOwnMention(address, words, claude))

/** Where a block of code begins and ends, until the rest of the text is done. Nobody can write these: they're taken out before. */
const PRE = ['\uE000', '\uE001'] as const
const PRE_MARKS = /[\uE000\uE001]/g
const inFence = (written: string) => {
  const code = written.replace(INVISIBLE, '') // now, or what's taken out later could make it end early
  const fence = '`'.repeat(Math.max(3, ...(code.match(/`+/g) ?? []).map(run => run.length + 1)))
  return `\n${fence}\n${code.replace(/^\n|\n$/g, '')}\n${fence}\n`
}

/** What's outside of such blocks. Marks that are only words there must not begin one. */
const aroundCode = (text: string, hasCode: boolean) => {
  const words = text.replace(INVISIBLE, '').replace(/\n\s*\n/g, '\n').replace(/^\n|\n$/g, '')
  return hasCode ? words.replace(/^([ \t]*)(?=`{3})/gm, '$1\\') : words
}

/** What apps display of a formatted message, and the addresses of its links, or null if the first may
 *  depend on the app in any way but the one that `hasLink` tells of. */
const display = (html: string, claude: string): string | null => {
  if (hasOddTable(html)) return null
  let isKnown = true
  const text = html.replace(PRE_MARKS, '').replace(LINK_OR_TAG, (_, address = '', words = '', end?: string, name?: string, attributes = '') => {
    if (name === undefined) return isOwnMention(address, words, claude) ? '@Claude' : `[${words.replace(/<[^<>]*>/g, '')}](${readAddress(address)})`
    const tag = name.toLowerCase()
    isKnown &&= (INLINE.has(tag) || BLOCK.has(tag)) && [...attributes.matchAll(/([a-z-]+)=/gi)].every(([, attribute]) => attribute.toLowerCase() === ATTRIBUTES[tag])
    if (tag === 'blockquote') return end ? '”\n' : '\n“'
    if (tag === 'pre') return end ? PRE[1] : PRE[0]
    if (tag === 'th' || tag === 'td') return end ? ' | ' : ''
    return INLINE.has(tag) ? '' : tag === 'li' && !end ? '\n- ' : '\n'
  })
  // What's left of a tag wasn't a tag we understand.
  if (!isKnown || /[<>]/.test(text)) return null
  // Every other part is what was in such a block. It stays as it is, because somebody may go on with that code.
  const parts = text.split(/\uE000([^\uE000\uE001]*)\uE001/)
  return parts.map((part, i) => (i % 2 ? inFence(decode(part)) : aroundCode(decode(part.replace(PRE_MARKS, '\n')), parts.length > 1))).join('')
}

/** The text of a message as people see it, and where its links go, which is all that the session gets
 *  to read. A message can carry a second, formatted version, which apps display instead of the first.
 *  Null if we can't be sure what they display. */
export const seenText = (content: Fields, claude: string): string | null => {
  const text = textOf(content)
  if (!text || !('formatted_body' in content)) return text
  const {format, formatted_body: html} = content
  if (format !== 'org.matrix.custom.html' || typeof html !== 'string') return null
  return display(html, claude)?.replace(INVISIBLE, '').trim().slice(0, MOST_READ) || null
}

/** Only what an id can have, so that the end of a sentence isn't taken for a part of it, and what's asked of the homeserver is an id. */
const MESSAGE_LINK = /https:\/\/matrix\.to\/#\/([^\s/?()<>"]{1,400})\/((?:\$|%24)[\w.:+=%-]{0,400}[\w+=%-])/g
const linksIn = (text: string, room: string): string[] => [...text.matchAll(MESSAGE_LINK)].flatMap(([, where, message]) => {
  try {
    const id = decodeURIComponent(message)
    return decodeURIComponent(where) === room && /^\$[\x21-\x7e]{1,254}$/.test(id) ? [id] : []
  } catch {
    return [] // broken percent-encoding
  }
})
/** Each costs requests and queries, of which Cloudflare lets us make only so many. */
const MOST_LINKED = 3
/** The messages of this room that one links to, where people see the link. Not in code, which somebody else may have written. */
export const linkedMessages = (content: Fields, claude: string, room: string): string[] => {
  if (hasTooManyMarks(wholeTextOf(content))) return [] // then there's no telling what's code
  const shown = linksIn(seenText(content, claude) ?? '', room)
  return [...new Set(linksIn(wordsOf(content), room))].filter(id => shown.includes(id)).slice(0, MOST_LINKED)
}
/** Whether the code of an extension may be in its text, also one that's cut off. Who sends that may not have written or read it. */
export const mayHaveExtension = (content: Fields, claude: string): boolean => [textOf(content), seenText(content, claude) ?? ''].some(text => /@name\s/.test(text))

/** What a session can look at. */
const VIEWABLE = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
/** Where a message's picture is, or null if it has none that we can get. */
export const pictureOf = ({msgtype, url, info}: Fields): string | null =>
  (msgtype === 'm.image' || (msgtype === 'm.file' && VIEWABLE.includes(fields(info).mimetype as string))) && isFileAddress(url) ? url : null

/** Something for a session to fetch. `hash` is that of an extension's code, and null for a picture. */
export interface Passed {
  url: string
  hash: string | null
}
/** The extension that a message brings as a file. What's said of it is its sender's word. */
export const extensionOf = ({msgtype, url, info, [IN_FILE]: about}: Fields): Passed | null => {
  const [{hash}, {size}] = [fields(about), fields(info)]
  return msgtype === 'm.file' && isFileAddress(url) && isHash(hash) && Number.isSafeInteger(size) && (size as number) <= MOST_IN_FILE ? {url, hash} : null
}

export interface Request {
  /** Null if we can't be sure that people see the same. */
  text: string | null
  /** The first message of the thread it was written in, or itself: answers go to that thread. */
  thread: string
  /** Whether Claude is called, by a mention or by name in a voice message. Without that, it's only for a session that is at work in that thread. */
  addressed: boolean
  /** The message it answers, if it was written as an answer. */
  answers: string | null
  /** That one and the first of the thread, which the asker may expect Claude to have read. */
  refersTo: string[]
}

const REQUESTS = ['m.text', 'm.image', 'm.file', 'm.video', 'm.audio']

/** The message that this one answers, if it was written as an answer. */
export const answeredBy = (content: Fields): string | null => {
  const {rel_type: relation, is_falling_back: isFallback, 'm.in_reply_to': answered} = fields(content['m.relates_to'])
  const {event_id: id} = fields(answered)
  return typeof id === 'string' && !(relation === 'm.thread' && isFallback === true) ? id : null
}

/** What a message says as a request, whether or not it's for Claude. Null if it can't be one. */
export const readRequest = (event: MatrixEvent, claude: string): Request | null => {
  const {id, type, content} = event
  const {rel_type: relation, event_id: related} = fields(content['m.relates_to'])
  if (type !== 'm.room.message' || !REQUESTS.includes(content.msgtype as string)) return null
  // An edit is a message of its own, so a corrected typo would ask again. And a message that relates
  // to another in any way but a thread can't have a thread to answer in.
  if (relation !== undefined && relation !== 'm.thread') return null
  const root = relation === 'm.thread' && typeof related === 'string' ? related : null
  // Nobody says the @. Until 2026-12-31, achat wrote it for them.
  const addressed = addresses(content, claude) || (isVoice(event) && afterName(textOf(content)) !== null)
  const reply = answeredBy(content)
  return {
    text: seenText(content, claude),
    thread: root ?? id,
    addressed,
    answers: reply,
    refersTo: [...new Set([root, reply].filter(other => other !== null))],
  }
}

/** Null if it isn't for Claude. Of a voice message, only `withFirstWords` tells whether its words count. */
export const parseRequest = (event: MatrixEvent, claude: string): Request | null => {
  const request = readRequest(event, claude)
  return request && (request.addressed || request.thread !== event.id) ? request : null
}

// Pickers offer several, and nobody means to say something else with another one. Not 👍: that's also "seen".
const CHECK_MARK = /^[✅✔☑][\uFE0E\uFE0F]?$/u

/** The message that a ✅ was put on, or another check mark. */
export const parseTick = ({type, content}: MatrixEvent): string | null => {
  const {rel_type: relation, event_id: related, key} = fields(content['m.relates_to'])
  const isCheckMark = typeof key === 'string' && CHECK_MARK.test(key)
  return type === 'm.reaction' && relation === 'm.annotation' && isCheckMark && typeof related === 'string' ? related : null
}
