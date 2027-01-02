import type {TimelineItemContentView} from '@/engine/generated/protocol'
import type {FileOf} from './api'
import {isEncryptedSource, sourceOfTiny, toAttachment} from './attachments'
import {fieldsOf} from './raw'
import {isMarked} from './words'

/** The photo, video or sticker that a quote is of. Only what's needed to load it, because every quote is compared whenever a message
 *  changes. `roomId` is for the limits of extensions (`src/chat/oneRoom.ts`). */
export interface QuotedPicture extends FileOf {
  roomId: string
  /** Another one for another file. `content` can be written in two ways for the same. */
  address: string
}

export const addressOf = (source: string): string => (isEncryptedSource(source) && /"url":"([^"]+)"/.exec(source)?.[1]) || source

const WITH_PICTURE = ['m.image', 'm.video', 'm.sticker']
/** Null for anything else, for what its sender hid, and if there's nothing small to show. */
export const quotedPicture = (roomId: string, {kind, attachment, content: {source, thumbnail}}: FileOf): QuotedPicture | null => {
  if (!WITH_PICTURE.includes(kind) || !attachment || isMarked({attachment})) return null
  const file = {kind, attachment, content: {source, thumbnail}}
  const small = sourceOfTiny(file)
  return small !== null || attachment.blurhash ? {...file, roomId, address: addressOf(small ?? '')} : null
}

/** As the engine has it. Anything else with an address in it, the engine fetches without decrypting it. */
const sourceIn = (file: unknown, url: unknown): string | null => {
  if (typeof fieldsOf(file).url === 'string') return JSON.stringify({file})
  return typeof url === 'string' ? url : null
}

/** The same from an event that's looked up by itself, with the engine's rules for a loaded message. Somebody else wrote it. */
export const pictureInEvent = (roomId: string, type: unknown, given: unknown, isHidden: boolean): QuotedPicture | null => {
  const written = fieldsOf(given)
  const kind = type === 'm.sticker' ? type : written.msgtype
  const source = sourceIn(written.file, written.url)
  if (typeof kind !== 'string' || source === null) return null
  const info = fieldsOf(written.info)
  const content = {
    kind: kind.slice(2), filename: written.filename ?? written.body, source, thumbnail: sourceIn(info.thumbnail_file, info.thumbnail_url),
    mime: info.mimetype, size: info.size, width: info.w, height: info.h, blurhash: info['xyz.amorgan.blurhash'] ?? info.blurhash, spoiler: isHidden ? '' : null,
  }
  return quotedPicture(roomId, {kind, content, attachment: toAttachment(content as unknown as TimelineItemContentView)})
}
