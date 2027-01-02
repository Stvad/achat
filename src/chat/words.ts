import type {LatestEventKind} from '@/engine/generated/protocol'
import {leadsToWeb, PERSON_ID, webAddress} from './address'
import type {Message} from './api'
import {remembered} from './core'
import {toOutgoing} from '../../shared/markdown'

/** An event may have 65,536 bytes. Encrypting makes it a third longer, and then there's who sent it and with which keys. */
const MOST_BYTES = 47_000
const sizeOf = (content: unknown): number => new TextEncoder().encode(JSON.stringify(content)).length
/** Whether a text can be sent as one message. It's in there twice, once as HTML, and some characters take six in that. */
export const fitsInOne = (body: string): boolean => sizeOf(toOutgoing({body})) <= MOST_BYTES
/** The same if it goes only once, as text. */
export const fitsPlain = (body: string): boolean => sizeOf(body) <= MOST_BYTES

const DROPPED = 'script, style, template, textarea, mx-reply, title, noscript, iframe, object, svg, math'

/** HTML that a stranger wrote, as data. Leaves in it only words that will be shown, so that its text is what the reader sees. */
export const parseFormatted = (html: string): HTMLElement => {
  const {body} = new DOMParser().parseFromString(html, 'text/html')
  body.querySelectorAll(DROPPED).forEach(element => element.remove())
  // Pictures in the text are custom emoji, which would have to be loaded. Their names will do.
  body.querySelectorAll('img').forEach(image => image.replaceWith(image.getAttribute('alt') || image.getAttribute('title') || ''))
  return body
}

/** The person a link stands for, in either of the two ways Matrix writes that. */
export const mentionedUser = (href: string): string | null => {
  try {
    const [, id] = /^https:\/\/matrix\.to\/#\/([^/?]+)/.exec(href) ?? []
    const [, name] = /^matrix:u\/([^/?]+)/.exec(href) ?? []
    const user = id ? decodeURIComponent(id) : name ? `@${decodeURIComponent(name)}` : ''
    return PERSON_ID.test(user) ? user : null
  } catch {
    return null
  }
}

const ON_ITS_OWN = 'br, p, div, li, blockquote, pre, tr, td, th, hr, h1, h2, h3, h4, h5, h6'

/** The words of formatted text that show before anybody taps something in it, with `instead` for each stretch behind a spoiler. */
export const shownIn = (html: string, instead = ''): string => {
  const body = parseFormatted(html)
  body.querySelectorAll('[data-mx-spoiler]').forEach(each => each.replaceWith(instead))
  body.querySelectorAll(ON_ITS_OWN).forEach(each => each.after(' ')) // or the last word of a line would run into the next
  return body.textContent ?? ''
}

/** The addresses that a message shows before anybody taps something in it. None for one that's deleted or can't be read. */
export const linksShownIn = remembered(({content: {html}}: Pick<Message, 'content'>): ReadonlySet<string> => {
  if (typeof html !== 'string') return new Set()
  const links = [...parseFormatted(html).querySelectorAll('a[href]')].filter(link => !link.closest('[data-mx-spoiler]'))
  return new Set(links.map(link => link.getAttribute('href')!).flatMap(href => (URL.canParse(href) ? [new URL(href).href] : [])))
})

/** What it's called in a few words. `public/sw/words.js` has the same for notifications. A quote and a message's menu have a
 *  document's name instead (`wordsFor`), and the list of chats can't: the engine doesn't give it there. */
export const KIND_NAME: Record<Exclude<LatestEventKind, 'text'>, string> = {
  image: 'Photo', video: 'Video', audio: 'Audio', voice: 'Voice message', file: 'File', sticker: 'Sticker', location: 'Location', poll: 'Poll',
}
/** Of these the name isn't said, because mostly a camera made it up. A person named a document. */
const FILES: Partial<Record<string, string>> = {'m.image': KIND_NAME.image, 'm.video': KIND_NAME.video, 'm.audio': KIND_NAME.audio, 'm.file': KIND_NAME.file}
const INSTEAD: Partial<Record<string, string>> = {
  deleted: 'A message that was deleted', undecryptable: 'A message that can’t be decrypted yet', unsupported: 'Something achat can’t show yet',
  'm.sticker': KIND_NAME.sticker, gallery: 'Several files',
}

/** What a document is called where one can get it. Its sender chose the name, and it mustn't pass for another kind of file. */
export const documentName = (name: string): string => plainLine(name) ?? KIND_NAME.file

/** What there is to say of a message, from wherever that's known. */
export interface Said extends Pick<Message, 'kind' | 'body' | 'caption'> {
  voice: boolean
  /** Whether its sender hid the file. */
  marked: boolean
  /** Of the text, or of the caption. A loaded message has some for plain text, too. */
  html: unknown
}
const onOneLine = (words: string) => words.replace(/\s+/g, ' ').trim()
/** What looks like a space: some of it isn't one to JavaScript. */
const GAPS = /[\p{Cc}\s\u2800\u3164\u115F\u1160\uFFA0]+/gu
const REORDERING = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g
/** A name that somebody else chose, without lines, gaps or directions of its own. Null if there's nothing to see. */
export const plainLine = (name: string): string | null => {
  const line = name.replace(REORDERING, '').replace(GAPS, ' ').trim()
  return line.replace(/\p{Default_Ignorable_Code_Point}/gu, '').trim() ? line : null
}
/** So many characters of it at most, and one that says so. */
export const cutShort = (line: string, longest: number): string => {
  const characters = [...line]
  return characters.length > longest ? `${characters.slice(0, longest).join('').trimEnd()}…` : line
}
const [LONGEST_TITLE, LONGEST_DESCRIPTION] = [150, 300]
const shownWords = (value: unknown, longest: number) => cutShort((typeof value === 'string' && plainLine(value.toWellFormed())) || '', longest)
/** What's shown of the words in a link's preview, and sent of them: the engine refuses a message with half an emoji. Empty if there are none. */
export const previewWords = ({title, description}: {title: unknown; description: unknown}) => ({title: shownWords(title, LONGEST_TITLE), description: shownWords(description, LONGEST_DESCRIPTION)})
const captionFrom = ({caption, html}: Pick<Said, 'caption' | 'html'>) => {
  if (caption === null || typeof html !== 'string') return caption
  return shownIn(html).trim() && onOneLine(shownIn(html, '…'))
}
/** What was written with a file, without what its sender hid: empty if that's all of it. Null if nothing was. */
export const captionOf = remembered(({caption, content: {html}}: Pick<Message, 'caption' | 'content'>) => captionFrom({caption, html}))
/** The same on one line, and empty for nothing. */
export const captionLine = (of: Pick<Said, 'caption' | 'html'>): string => onOneLine(captionFrom(of) ?? '')
/** Whether its sender hid the file. The engine tells that only of photos and videos. */
export const isMarked = ({attachment}: Pick<Message, 'attachment'>): boolean => typeof attachment?.spoiler === 'string'
/** Instead of the file's name, which can give away what's in it. */
export const hiddenName = (isVideo: boolean): string => (isVideo ? 'Hidden video' : 'Hidden photo')
/** To tell one from others where it isn't shown itself: a text by its words, and a file by its name. */
export const calledBy = (message: Pick<Message, 'kind' | 'body' | 'attachment'>): string =>
  isMarked(message) && message.body === message.attachment!.filename ? hiddenName(message.kind === 'm.video') : message.body
/** The chat never shows the plain text beside formatted text, so that isn't used here either: it can have what a spoiler hides. */
export const wordsFor = ({kind, body, caption, voice, marked, html}: Said): string => {
  const file = voice ? KIND_NAME.voice : FILES[kind]
  const written = file ? captionLine({caption, html}) : ''
  const name = kind === 'm.file' && !marked ? plainLine(body) : null
  const before = plainLine(written)
  if (name) return before ? `${before} (${name})` : name
  if (file) return [file, written].filter(Boolean).join(': ')
  if (typeof html !== 'string') return onOneLine(caption || (INSTEAD[kind] ?? body))
  if (shownIn(html).trim()) return onOneLine(shownIn(html, '…'))
  return INSTEAD[kind] ?? (body && 'Hidden words')
}
/** A message in a few words, where it isn't shown itself: what was written, or else what it is. */
export const inWords = remembered(({kind, body, caption, attachment, content: {html}}: Pick<Message, 'kind' | 'body' | 'caption' | 'attachment' | 'content'>): string =>
  wordsFor({kind, body, caption, voice: attachment?.voice ?? false, marked: isMarked({attachment}), html}))
export const nobodyAt = (personId: string): string => `Nobody has the address ${personId}. Check the spelling.`

const ADDRESS = /https:\/\/[^\s<>"`\p{C}]+/gu
/** What ends a sentence isn't part of an address. A closing bracket is, if it's opened in there. */
const withoutEnd = (found: string): string => {
  const start = found.replace(/[.,;:!?'’”»…*_~]+$/, '')
  const isClosed = start.endsWith(')') && start.split(')').length > start.split('(').length
  return isClosed || /[\]}]$/.test(start) ? withoutEnd(start.slice(0, -1)) : start
}

/** The first address in what somebody writes that can have a preview, as they wrote it. Not one in code, nor in
 *  a quote: that's somebody else's. */
export const linkIn = (body: string): string | null => {
  if (!body.includes('https://')) return null
  const words = body.replace(/(`+)[\s\S]*?\1/g, ' ').replace(/^\s*>.*$/gm, '')
  return [...words.matchAll(ADDRESS)].map(([found]) => withoutEnd(found))
    .find(link => leadsToWeb(webAddress(link))) ?? null
}
