import type {ChatCore} from './core'
import {isHeic} from './measure'

/** The place where a photo or video was taken, which phones write into the file. */
export interface Location {
  /** Whether there's a choice about it: a HEIC photo loses it anyway on its way to being a JPEG. */
  has(file: File): Promise<boolean>
  /** Whether files sent to this room keep it. They don't unless someone chose so. */
  isKept(roomId: string): Promise<boolean>
  /** Goes for everything sent from now on, and on this person's other devices. Rejects if it couldn't be
   *  saved, and then holds until achat closes. */
  keep(roomId: string, keep: boolean): Promise<void>
}

// Everything here is overwritten in place. Nothing moves, so the rest of the file stays valid
// without having to be understood.
/** EXIF is a small TIFF file. It's the whole file in raw photos. In others one of these stands before
 *  it: a mark, in WebP a mark and four bytes of size, in some HEIC nothing but an offset of zero. In
 *  PNG its checksum no longer fits afterwards. Programs skip such a block and show the picture. */
const EXIF = /(?:^|\0{4}|Exif\0\0|eXIf|EXIF[^]{4})(?=II\*\0|MM\0\*)/g
const TIFF_MARK = 4
/** What says how long EXIF is, right before it: where its size stands and from where that counts, both
 *  in bytes before the start. */
const SIZED = [
  {before: /\xff\xe1[^]{2}Exif\0\0$/, size: 8, from: 8, read: (view: DataView, at: number) => view.getUint16(at)},
  {before: /[^]{4}eXIf$/, size: 8, from: 0, read: (view: DataView, at: number) => view.getUint32(at)},
  {before: /EXIF[^]{4}$/, size: 4, from: 0, read: (view: DataView, at: number) => view.getUint32(at, true)},
  {before: /EXIF[^]{4}Exif\0\0$/, size: 10, from: 6, read: (view: DataView, at: number) => view.getUint32(at, true)},
]
/** Where nothing says it. JPEG has no room for more. */
const MAX_EXIF = 0xffff
const XMP = /exif:GPS\w+\s*=\s*(["'])[^"']*\1|<exif:(GPS\w+)[^>]*>[^<]*<\/exif:\2>/g
/** ISO 6709, such as +48.8582+002.2945/, which is how both iPhones and Android write it into videos. */
const COORDINATES = /[+-]\d{2}\.\d+[+-]\d{3}\.\d+(?:[+-]\d+(?:\.\d+)?)?\/?/g

/** One character for each byte, so that places in the text are places in the bytes. The characters
 *  aren't always the bytes: what's called latin1 here has others for 0x80 to 0x9f. */
const asText = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes)

const blank = (bytes: Uint8Array, text: string, pattern: RegExp): boolean => {
  const found = [...text.matchAll(pattern)]
  found.forEach(({0: {length}, index}) => bytes.fill(0x20, index, index + length))
  return found.length > 0
}

/** Where the EXIF that begins at `start` ends. What comes after can be the picture. */
const exifEnd = (bytes: Uint8Array, text: string, start: number): number => {
  if (start === 0) return bytes.length // a raw photo
  const before = text.slice(Math.max(0, start - 16), start)
  const sized = SIZED.find(({before: pattern}) => pattern.test(before))
  if (!sized) return start + MAX_EXIF
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  return Math.max(start, start - sized.from + sized.read(view, start - sized.size))
}

const GPS_TAG = 0x8825
const ENTRY = 12
/** Bytes that one value of each EXIF type takes. */
const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8]

/** There are 32 kinds of GPS values. */
const MAX_VALUES = 32
/** The largest is a comment. */
const MAX_VALUE_SIZE = 4096

/** Empties the list of GPS values in EXIF data. Finds all of it before changing any: a wrong number in
 *  there must not lead to writing over the picture. */
const blankGps = (exif: Uint8Array): boolean => {
  const view = new DataView(exif.buffer, exif.byteOffset, exif.length)
  const little = view.getUint8(0) === 0x49
  const entriesAt = (list: number) => Array.from({length: view.getUint16(list, little)}, (_, i) => list + 2 + i * ENTRY)
  const places: [from: number, to: number][] = []
  for (const entry of entriesAt(view.getUint32(4, little))) {
    if (view.getUint16(entry, little) !== GPS_TAG) continue
    const list = view.getUint32(entry + 8, little)
    if (list === 0) continue
    const values = entriesAt(list)
    if (values.length > MAX_VALUES) throw new Error('That is no list of GPS values.')
    if (values.length) places.push([list, list + 2 + values.length * ENTRY])
    for (const value of values) {
      const size = (TYPE_SIZE[view.getUint16(value + 2, little)] ?? 0) * view.getUint32(value + 4, little)
      if (size <= 4) continue // it stands in the entry itself
      const at = view.getUint32(value + 8, little)
      if (size > MAX_VALUE_SIZE || at + size > exif.length) throw new Error('That is no GPS value.')
      places.push([at, at + size])
    }
  }
  places.forEach(([from, to]) => exif.fill(0, from, to))
  return places.length > 0
}

/** Another way videos have: a box of its own, with the place as numbers (`loci`, from 3GPP). It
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

/** Overwrites every place in `bytes`, and says whether there was one. Photos and videos get the same,
 *  because phones put short videos into photos, and editors put EXIF into videos. */
const blankPlaces = (bytes: Uint8Array): boolean => {
  const text = asText(bytes)
  let found = false
  for (const {index, 0: {length}} of text.matchAll(EXIF)) {
    const start = index + length
    try {
      found = blankGps(bytes.subarray(start, exifEnd(bytes, text, start))) || found
    } catch {
      // It can't be read here, but might be elsewhere. Without its mark nothing can.
      bytes.fill(0, start, start + TIFF_MARK)
      found = true
    }
  }
  return [found, blank(bytes, text, XMP), blank(bytes, text, COORDINATES), blankPlaceBoxes(bytes, text)].includes(true)
}

const fromPicture = async (file: Blob): Promise<BlobPart[] | null> => {
  const bytes = new Uint8Array(await file.arrayBuffer())
  return blankPlaces(bytes) ? [bytes] : null
}

/** Boxes that hold the pictures and sound, which can be hundreds of megabytes, or nothing. */
const SKIPPED = ['mdat', 'free', 'skip']

/** Everything but what's in those boxes. What lies between two of them is searched as one, because a wrong size
 *  can end a box in the middle of a place. */
const fromVideo = async (file: Blob): Promise<BlobPart[] | null> => {
  const parts: BlobPart[] = []
  let found = false
  let searched = 0
  const search = async (end: number) => {
    const bytes = new Uint8Array(await file.slice(searched, end).arrayBuffer())
    found = blankPlaces(bytes) || found
    parts.push(bytes)
  }
  let at = 0
  while (at + 8 <= file.size) {
    const head = new DataView(await file.slice(at, at + 16).arrayBuffer())
    const short = head.getUint32(0)
    // 1 means that the size follows as a longer number, 0 that it goes on to the end.
    const isLong = short === 1 && head.byteLength === 16
    const size = isLong ? Number(head.getBigUint64(8)) : short || file.size - at
    const end = at + size
    // Nobody can tell where a box ends that claims to be smaller than its own head, or to go on after the file.
    if (size < (isLong ? 16 : 8) || end > file.size) break
    if (SKIPPED.includes(asText(new Uint8Array(head.buffer, 4, 4)))) {
      await search(at)
      parts.push(file.slice(at, end))
      searched = end
    }
    at = end
  }
  await search(file.size)
  return found ? parts : null
}

/** Most raw photos are TIFF. */
const isTiff = async (file: Blob) => /^(II\*\0|MM\0\*)/.test(asText(new Uint8Array(await file.slice(0, TIFF_MARK).arrayBuffer())))

const cleaned = async (file: File): Promise<BlobPart[] | null> => {
  // Browsers and file apps don't know every kind of file, HEIC among them.
  const known = /^(image|video)\//.test(file.type)
  const is = (kind: string, names: RegExp) => (known ? file.type.startsWith(kind) : names.test(file.name))
  if (is('image/', /\.(jpe?g|hei[cf]s?|webp|avif|png)$/i)) return fromPicture(file)
  if (is('video/', /\.(mp4|mov|m4v|3gp|3g2)$/i)) return fromVideo(file)
  return !known && await isTiff(file) ? fromPicture(file) : null
}

export const hasLocation = async (file: File): Promise<boolean> => (await cleaned(file)) !== null

/** The same file if it says nothing about a place. */
export const withoutLocation = async (file: File): Promise<File> => {
  const parts = await cleaned(file)
  // Again until nothing is found: in a broken file, what was overwritten can bring another one to light.
  return parts ? withoutLocation(new File(parts, file.name, {type: file.type, lastModified: file.lastModified})) : file
}

const SETTING = 'dev.achat.photo_location'
/** More than long enough for a saved choice to come back with a sync. */
const RETURN_MS = 60_000

/** What the server has for a room. Each choice has its own `id`, or an old one that comes late couldn't be told
 *  from the newest. */
type Setting = {keep?: unknown; id?: unknown} | null

interface Choice {
  keep: boolean
  id: string
  /** What the engine had when this was chosen. Undefined if that couldn't be read. */
  before: Promise<Setting | undefined>
  savedAt: number | null
}

export const createLocation = ({engine}: ChatCore): Location => {
  const {room_state: state} = engine.rpc
  /** Choices the server doesn't have yet, or hasn't sent back. */
  const chosen = new Map<string, Choice>()
  /** Of every choice made here. */
  const ids = new Set<unknown>()
  let saving: Promise<unknown> = Promise.resolve()
  // One after the other, so that the last one stays. By its turn there can be a newer one, or it was saved
  // already: again would undo what another device said since.
  const save = (roomId: string, choice: Choice) => {
    const done = saving.then(async () => {
      if (choice.savedAt !== null || chosen.get(roomId) !== choice) return
      await state.setAccountData({room_id: roomId, event_type: SETTING, content: {keep: choice.keep, id: choice.id}})
      choice.savedAt = Date.now()
    })
    saving = done.catch(() => {})
    return done
  }
  /** What this device last heard from the server, which can be older than what was chosen here. */
  const read = (roomId: string) => state.accountData({room_id: roomId, event_type: SETTING}).catch(() => undefined) as Promise<Setting | undefined>
  const isKept = async (roomId: string): Promise<boolean> => {
    const choice = chosen.get(roomId)
    const [setting, before] = [await read(roomId), await choice?.before]
    if (chosen.get(roomId) !== choice) return isKept(roomId) // something was chosen or came back meanwhile
    const onServer = setting?.keep === true
    if (!choice) return onServer
    if (setting?.id === choice.id) {
      chosen.delete(roomId)
      return onServer
    }
    // Another device said something since, before this yes or after it.
    const isOlder = ids.has(setting?.id) || JSON.stringify(setting) === JSON.stringify(before)
    if (choice.keep && (setting === undefined || !isOlder)) return onServer
    if (choice.savedAt === null) {
      void save(roomId, choice).catch(() => {})
      return choice.keep
    }
    // A no counts until it's back. A yes that takes longer than that is in doubt.
    const age = Date.now() - choice.savedAt
    return choice.keep && age >= 0 && age < RETURN_MS
  }

  return {
    has: async file => !isHeic(file) && hasLocation(file),
    isKept,
    keep: async (roomId, keep) => {
      const choice: Choice = {keep, id: crypto.randomUUID(), before: read(roomId), savedAt: null}
      ids.add(choice.id)
      chosen.set(roomId, choice)
      await save(roomId, choice)
    },
  }
}
