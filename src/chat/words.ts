import type {Message} from './api'

const NOT_SHOWN = '[data-mx-spoiler], mx-reply, script, style, template, textarea, title, noscript, iframe, object, svg, math'
const ON_ITS_OWN = 'br, p, div, li, blockquote, pre, tr, td, th, hr, h1, h2, h3, h4, h5, h6'

/** The words of formatted text that show where it's drawn. Not what's behind a spoiler. */
export const shownIn = (html: string): string => {
  const {body} = new DOMParser().parseFromString(html, 'text/html')
  body.querySelectorAll(NOT_SHOWN).forEach(each => each.remove())
  body.querySelectorAll(ON_ITS_OWN).forEach(each => each.after(' ')) // or the last word of a line would run into the next
  return body.textContent ?? ''
}

const INSTEAD: Partial<Record<string, string>> = {
  deleted: 'A message that was deleted', undecryptable: 'A message that can’t be decrypted yet', unsupported: 'Something achat can’t show yet',
  'm.image': 'Photo', 'm.video': 'Video', 'm.audio': 'Sound', 'm.sticker': 'Sticker',
}

/** A message in a few words, where it isn't shown itself: what was written, or else what it is. */
export const inWords = ({kind, body, caption, attachment, content: {html}}: Pick<Message, 'kind' | 'body' | 'caption' | 'attachment' | 'content'>): string => {
  const what = attachment?.voice ? 'Voice message' : INSTEAD[kind]
  if (typeof html !== 'string') return caption || (what ?? (body || (kind === 'gallery' ? 'Several files' : '')))
  return shownIn(html).replace(/\s+/g, ' ').trim() || (what ?? (html.includes('data-mx-spoiler') ? 'Hidden words' : body))
}
