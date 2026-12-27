import type {LatestEventKind} from '@/engine/generated/protocol'
import type {Message} from './api'

/** `public/sw/words.js` has them for notifications. */
const NAMES: Record<Exclude<LatestEventKind, 'text'>, string> = {
  image: 'Photo', video: 'Video', audio: 'Audio', voice: 'Voice message', file: 'File', sticker: 'Sticker', location: 'Location', poll: 'Poll',
}
type Kind = keyof typeof NAMES

/** What something is, and the words that come with it, if any. */
export const named = (kind: Kind, words: string | null): string => [NAMES[kind], words].filter(Boolean).join(': ')

const FILES: ReadonlyMap<unknown, Kind> = new Map([['m.image', 'image'], ['m.video', 'video'], ['m.audio', 'audio'], ['m.file', 'file']])
/** What a `kind` or `msgtype` is, if it's a file. Its name is mostly one that a camera made up, so it isn't among its words. */
export const fileKind = (type: unknown, voice: boolean): Kind | null => (voice && type === 'm.audio' ? 'voice' : FILES.get(type) ?? null)

/** A message in a few words, for where it isn't shown itself. */
export const inWords = ({kind, body, caption, attachment}: Pick<Message, 'kind' | 'body' | 'caption' | 'attachment'>): string => {
  if (kind === 'm.sticker') return named('sticker', body)
  const file = fileKind(kind, attachment?.voice ?? false)
  return file ? named(file, caption) : caption ?? body
}
