import type {LatestEventKind} from '@/engine/generated/protocol'
import type {Message} from './api'

/** `public/sw/words.js` has some of them for notifications. */
const NAMES: Record<Exclude<LatestEventKind, 'text'>, string> = {
  image: 'Photo', video: 'Video', audio: 'Audio', voice: 'Voice message', file: 'File', sticker: 'Sticker', location: 'Location', poll: 'Poll',
}
type Kind = keyof typeof NAMES

/** What something is, and the words that come with it, if any. */
export const named = (kind: Kind, words: string | null): string => [NAMES[kind], words].filter(Boolean).join(': ')

const FILES: ReadonlyMap<unknown, Kind> = new Map([['m.image', 'image'], ['m.video', 'video'], ['m.audio', 'audio'], ['m.file', 'file']])
/** What a `kind` or `msgtype` is, if it's a file. Its name is mostly one that a camera made up, so it isn't among its words. */
export const fileKind = (type: unknown, voice: boolean): Kind | null => (voice && type === 'm.audio' ? 'voice' : FILES.get(type) ?? null)

/** The plain text of a message says what its sender hid, and a quote has nothing to tap to see that. */
export const withoutHidden = (text: string, html: unknown): string => {
  if (typeof html !== 'string' || !/data-mx-spoiler/i.test(html)) return text
  const {body} = new DOMParser().parseFromString(html, 'text/html')
  body.querySelectorAll('mx-reply').forEach(each => each.remove())
  const hidden = body.querySelectorAll('[data-mx-spoiler]')
  hidden.forEach(each => each.replaceWith('…'))
  return hidden.length ? body.textContent : text
}

/** A message in a few words, for where it isn't shown itself. */
export const inWords = ({kind, body, caption, attachment, content}: Pick<Message, 'kind' | 'body' | 'caption' | 'attachment' | 'content'>): string => {
  if (kind === 'unsupported') return 'Something achat can’t show yet'
  if (kind === 'm.sticker') return named('sticker', body)
  const file = fileKind(kind, attachment?.voice ?? false)
  const words = withoutHidden(caption ?? body, content.html)
  return file ? named(file, caption && words) : words
}
