import type {ChatCore} from './core'
import {isHeic} from './measure'

/** The place where a photo or video was taken, which phones write into the file. */
export interface Location {
  /** Whether there's a choice about it: a HEIC photo loses it anyway on its way to being a JPEG. */
  has(file: File): Promise<boolean>
  /** Whether files sent to this room keep it. They don't unless someone chose so. */
  isKept(roomId: string): Promise<boolean>
  /** Goes for everything sent from now on, and on this person's other devices. */
  keep(roomId: string, keep: boolean): Promise<void>
}

// Everything here is overwritten in place. Nothing moves, so the rest of the file stays valid
// without having to be understood.
/** As in JPEG and HEIC, or in WebP, where four bytes of size stand before it. */
const EXIF = /(?:Exif\0\0|EXIF[^]{4})(?=II\*\0|MM\0\*)/g
const XMP = /exif:GPS\w+\s*=\s*(["'])[^"']*\1|<exif:(GPS\w+)[^>]*>[^<]*<\/exif:\2>/g
/** ISO 6709, such as +48.8582+002.2945/, which is how both iPhones and Android write it into videos. */
const COORDINATES = /[+-]\d{2}\.\d+[+-]\d{3}\.\d+(?:[+-]\d+(?:\.\d+)?)?\/?/g

/** One character for each byte, so that places in the text are places in the bytes. */
const asText = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes)

const blank = (bytes: Uint8Array, text: string, pattern: RegExp): boolean => {
  const found = [...text.matchAll(pattern)]
  found.forEach(({0: {length}, index}) => bytes.fill(0x20, index, index + length))
  return found.length > 0
}

const GPS_TAG = 0x8825
const ENTRY = 12
/** Bytes that one value of each EXIF type takes. */
const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8]

/** Empties the list of GPS values in EXIF data. */
const blankGps = (exif: Uint8Array): boolean => {
  const view = new DataView(exif.buffer, exif.byteOffset, exif.length)
  const little = view.getUint8(0) === 0x49
  const entriesAt = (list: number) => Array.from({length: view.getUint16(list, little)}, (_, i) => list + 2 + i * ENTRY)
  let found = false
  for (const entry of entriesAt(view.getUint32(4, little))) {
    if (view.getUint16(entry, little) !== GPS_TAG) continue
    const list = view.getUint32(entry + 8, little)
    const values = entriesAt(list)
    for (const value of values) {
      const size = (TYPE_SIZE[view.getUint16(value + 2, little)] ?? 0) * view.getUint32(value + 4, little)
      // Up to four bytes stand in the entry itself.
      if (size > 4) exif.fill(0, view.getUint32(value + 8, little), view.getUint32(value + 8, little) + size)
    }
    exif.fill(0, list, list + 2 + values.length * ENTRY)
    found ||= values.length > 0
  }
  return found
}

const fromPicture = async (file: Blob): Promise<BlobPart[] | null> => {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const text = asText(bytes)
  let found = false
  for (const {index, 0: {length}} of text.matchAll(EXIF)) {
    try {
      found = blankGps(bytes.subarray(index + length)) || found
    } catch {
      // It can't be read here, but might be elsewhere. Without its start nothing can.
      bytes.fill(0, index + length, index + length + 8)
      found = true
    }
  }
  found = blank(bytes, text, XMP) || found
  // Phones that film a moment along with a photo put the video in the same file.
  found = blank(bytes, text, COORDINATES) || found
  return found ? [bytes] : null
}

/** The other way videos have: a box of its own, with the place as numbers (3GPP TS 26.244, 8.13). It
 *  becomes a box of nothing. */
const blankPlaceBoxes = (bytes: Uint8Array, text: string): boolean => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const boxes = [...text.matchAll(/loci/g)].filter(({index}) => {
    const size = index >= 4 ? view.getUint32(index - 4) : 0
    return size >= 28 && index - 4 + size <= bytes.length
  })
  boxes.forEach(({index}) => {
    bytes.fill(0, index, index - 4 + view.getUint32(index - 4))
    bytes.set(new TextEncoder().encode('free'), index)
  })
  return boxes.length > 0
}

/** Reads only the part that describes the video, because the rest can be hundreds of megabytes. */
const fromVideo = async (file: Blob): Promise<BlobPart[] | null> => {
  for (let at = 0; at + 8 <= file.size;) {
    const head = new DataView(await file.slice(at, at + 16).arrayBuffer())
    const type = asText(new Uint8Array(head.buffer, 4, 4))
    const short = head.getUint32(0)
    // 1 means that the size follows as a longer number, 0 that it goes on to the end.
    const size = short === 1 && head.byteLength === 16 ? Number(head.getBigUint64(8)) : short || file.size - at
    if (size < 8) return null
    if (type === 'moov') {
      const bytes = new Uint8Array(await file.slice(at, at + size).arrayBuffer())
      const text = asText(bytes)
      const [asCoordinates, asBox] = [blank(bytes, text, COORDINATES), blankPlaceBoxes(bytes, text)]
      return asCoordinates || asBox ? [file.slice(0, at), bytes, file.slice(at + size)] : null
    }
    at += size
  }
  return null
}

const cleaned = (file: File): Promise<BlobPart[] | null> => {
  // Browsers leave the type empty for kinds of files they don't know, HEIC among them.
  const is = (kind: string, names: RegExp) => file.type.startsWith(kind) || (!file.type && names.test(file.name))
  if (is('image/', /\.(jpe?g|hei[cf]|webp|avif)$/i)) return fromPicture(file)
  return is('video/', /\.(mp4|mov|m4v|3gp)$/i) ? fromVideo(file) : Promise.resolve(null)
}

export const hasLocation = async (file: File): Promise<boolean> => (await cleaned(file)) !== null

/** The same file if it says nothing about a place. */
export const withoutLocation = async (file: File): Promise<File> => {
  const parts = await cleaned(file)
  return parts ? new File(parts, file.name, {type: file.type, lastModified: file.lastModified}) : file
}

const SETTING = 'dev.achat.photo_location'

export const createLocation = ({engine}: ChatCore): Location => {
  const {room_state: state} = engine.rpc
  /** The server's copy comes back only with the next sync. */
  const chosen = new Map<string, boolean>()
  return {
    has: async file => !isHeic(file) && hasLocation(file),
    isKept: async roomId => {
      const saved = chosen.get(roomId)
      if (saved !== undefined) return saved
      const setting = await state.accountData({room_id: roomId, event_type: SETTING}).catch(() => null) as {keep?: unknown} | null
      return setting?.keep === true
    },
    keep: async (roomId, keep) => {
      chosen.set(roomId, keep)
      await state.setAccountData({room_id: roomId, event_type: SETTING, content: {keep}})
        .catch(error => console.warn('The choice about locations holds only until achat closes', error))
    },
  }
}
