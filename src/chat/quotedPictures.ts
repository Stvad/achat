import type {FileOf} from './api'
import {toAttachment} from './attachments'
import type {TimelineItemContentView} from '@/engine/generated/protocol'
import {isMarked} from './words'

/** The photo, video or sticker that a quote is of. Only what `attachments.tiny` and `attachments.blur` need: every quote is compared
 *  whenever a message changes. */
export interface QuotedPicture extends FileOf {
  roomId: string
}

/** Up to this size, in bytes, a file is as good as a small picture of it. */
export const LIGHT_FILE = 500_000

/** The engine gives an address, or for what's encrypted JSON as in the message. The server can't make those smaller. */
export const isEncryptedSource = (source: string): boolean => source.startsWith('{')

/** What to fetch for a tiny picture. Null if only the whole of a large file would do. */
export const sourceOfTiny = ({kind, attachment, content: {source, thumbnail}}: FileOf): string | null => {
  if (typeof thumbnail === 'string') return thumbnail
  if (kind === 'm.video' || typeof source !== 'string') return null
  // Nobody says how large a sticker is, and none is.
  const isLight = kind === 'm.sticker' || (attachment?.size ?? Infinity) <= LIGHT_FILE
  return isLight || !isEncryptedSource(source) ? source : null
}

const WITH_PICTURE = ['m.image', 'm.video', 'm.sticker']
/** Null for anything else, for what its sender hid, and if there's nothing small to show. */
export const quotedPicture = (roomId: string, {kind, attachment, content: {source, thumbnail}}: FileOf): QuotedPicture | null => {
  if (!WITH_PICTURE.includes(kind) || !attachment || isMarked({attachment})) return null
  const picture = {roomId, kind, attachment, content: {source, thumbnail}}
  return attachment.blurhash || sourceOfTiny(picture) !== null ? picture : null
}

type Fields = Readonly<Record<string, unknown>>
const fieldsOf = (value: unknown): Fields => (typeof value === 'object' && value !== null ? value as Fields : {})
const sourceIn = (file: unknown, url: unknown): string | null => {
  if (typeof fieldsOf(file).url === 'string') return JSON.stringify(file)
  return typeof url === 'string' ? url : null
}

/** The file in an event that's looked up by itself, as the engine has it of a loaded message. Somebody else wrote it. */
export const fileInEvent = (type: unknown, given: unknown, isHidden: boolean): FileOf | null => {
  const written = fieldsOf(given)
  const kind = type === 'm.sticker' ? type : written.msgtype
  const source = sourceIn(written.file, written.url)
  if (typeof kind !== 'string' || !WITH_PICTURE.includes(kind) || source === null) return null
  const info = fieldsOf(written.info)
  const content = {
    kind: kind.slice(2), filename: written.filename ?? written.body, source, thumbnail: sourceIn(info.thumbnail_file, info.thumbnail_url),
    mime: info.mimetype, size: info.size, width: info.w, height: info.h, blurhash: info['xyz.amorgan.blurhash'] ?? info.blurhash, spoiler: isHidden ? '' : null,
  }
  return {kind, content, attachment: toAttachment(content as unknown as TimelineItemContentView)}
}
