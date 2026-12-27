import type {Message} from './api'
import {remembered} from './core'

const DROPPED = 'script, style, template, textarea, mx-reply, title, noscript, iframe, object, svg, math'

/** HTML that a stranger wrote, as data. Leaves in it only words that will be shown, so that its text is what the reader sees. */
export const parseFormatted = (html: string): HTMLElement => {
  const {body} = new DOMParser().parseFromString(html, 'text/html')
  body.querySelectorAll(DROPPED).forEach(element => element.remove())
  // Pictures in the text are custom emoji, which would have to be loaded. Their names will do.
  body.querySelectorAll('img').forEach(image => image.replaceWith(image.getAttribute('alt') || image.getAttribute('title') || ''))
  return body
}

const ON_ITS_OWN = 'br, p, div, li, blockquote, pre, tr, td, th, hr, h1, h2, h3, h4, h5, h6'

/** The words of formatted text that show before anybody taps something in it, with `instead` for each stretch behind a spoiler. */
export const shownIn = (html: string, instead = ''): string => {
  const body = parseFormatted(html)
  body.querySelectorAll('[data-mx-spoiler]').forEach(each => each.replaceWith(instead))
  body.querySelectorAll(ON_ITS_OWN).forEach(each => each.after(' ')) // or the last word of a line would run into the next
  return body.textContent ?? ''
}

const INSTEAD: Partial<Record<string, string>> = {
  deleted: 'A message that was deleted', undecryptable: 'A message that can’t be decrypted yet', unsupported: 'Something achat can’t show yet',
  'm.image': 'Photo', 'm.video': 'Video', 'm.audio': 'Sound', 'm.sticker': 'Sticker',
}

const HIDDEN = '…'
const isAllHidden = (words: string) => words.replaceAll(HIDDEN, '').trim() === ''

/** What there is to say of a message, from wherever that's known. */
export interface Said extends Pick<Message, 'kind' | 'body' | 'caption'> {
  voice: boolean
  /** Of the text, or of the caption. */
  html: unknown
}
/** The chat never shows the plain text beside formatted text, so that isn't used here either: it can have what a spoiler hides. */
export const wordsFor = ({kind, body, caption, voice, html}: Said): string => {
  const what = voice ? 'Voice message' : INSTEAD[kind]
  if (typeof html !== 'string') return caption || (what ?? (body || (kind === 'gallery' ? 'Several files' : '')))
  const words = shownIn(html, HIDDEN).replace(/\s+/g, ' ').trim()
  return isAllHidden(words) ? what ?? (caption === null ? 'Hidden words' : body) : words
}
/** A message in a few words, where it isn't shown itself: what was written, or else what it is. */
export const inWords = remembered(({kind, body, caption, attachment, content: {html}}: Pick<Message, 'kind' | 'body' | 'caption' | 'attachment' | 'content'>): string =>
  wordsFor({kind, body, caption, voice: attachment?.voice ?? false, html}))
