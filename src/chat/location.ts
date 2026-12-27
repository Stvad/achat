import type {ChatCore} from './core'
import {mayTellPlace} from './placeMarks'
import {asText, changePng, isPng, joined, type PngChanges} from './pngText'

/** Whether a file says where it was taken. `known` can be taken out. `unclear` means that it may say so
 *  in a way that achat can't read, so it can't be taken out either. */
export type PlaceIn = 'none' | 'known' | 'unclear'

/** The place where a photo or video was taken, which phones write into the file. */
export interface Location {
  /** Can take many seconds for a large video. Rejects when `signal` aborts. */
  look(file: File, signal?: AbortSignal): Promise<PlaceIn>
  /** Whether files sent to this room keep it. They don't unless someone chose so. */
  isKept(roomId: string): Promise<boolean>
  /** Goes for everything sent from now on, and on this person's other devices. Rejects if it couldn't be
   *  saved, and then holds until achat closes. */
  keep(roomId: string, keep: boolean): Promise<void>
}

// Everything here is overwritten in place. Nothing moves, so the rest of the file stays valid
// without having to be understood.
/** EXIF is a small TIFF file. It's the whole file in raw photos, some of which have a mark of their own
 *  (Olympus, Panasonic). In others one of these stands before it: a mark, in WebP a mark and four bytes of
 *  size, in some HEIC nothing but an offset of zero, in videos from Ricoh the name of a box. */
const EXIF = /(?:^|\0{4}|Exif\0\0|eXIf|RMKN|EXIF[^]{4})(?=II\*\0|MM\0\*)|^(?=IIR[OS]|MMOR|IIU\0)/g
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
/** Lightroom and others say `exif:GPSLatitude`, drones `drone-dji:GpsLatitude` or, by mistake,
 *  `GpsLongtitude`, and there are more. Each stands as an attribute or as an element of its own. What's before an
 *  attribute matters: without it, the kind of a video's box could be taken for the beginning of its name. */
const PLACE_NAME = String.raw`(?:[\w-]{1,40}:(?:gps\w+|latitude|longt?itude)|geo:(?:lat|long))\b`
const XMP = new RegExp(String.raw`<(${PLACE_NAME})[^<>]*(?:/>|>[^<]*</\1>)|(?<=[\s"'])${PLACE_NAME}\s*=\s*(["'])[^"']*\2`, 'gi')
/** Whatever still says this after the rest is taken out was written in a way that isn't known here. */
const LEFT_OVER = /gpsl(?:at|ongt?)itude|[:<"'](?:lat|longt?)itude\b/gi
/** ISO 6709, such as +48.8582+002.2945/, which is how both iPhones and Android write it into videos. Others leave out
 *  zeros or the fraction, or write minutes. Without a fraction or the end, it has to have all its digits: this is also
 *  searched for among the pictures of videos, where something shorter would be there by chance. */
const COORDINATES = (() => {
  const rest = String.raw`(?:[+-]\d+(?:\.\d+)?)?(?:CRS[\w-]{1,20})?/`
  return new RegExp([
    String.raw`[+-]\d{2,6}(?:\.\d+[+-]\d{1,7}(?:\.\d+)?|[+-]\d{1,7}\.\d+)${rest}`,
    String.raw`[+-](?:\d\d){1,3}[+-]\d(?:\d\d){1,3}${rest}`,
    String.raw`[+-]\d{2}\.\d+[+-]\d{3}\.\d+(?:[+-]\d+(?:\.\d+)?)?`,
  ].join('|'), 'g')
})()

/** Everything in some bytes that a pattern finds. */
type FindAll = (pattern: RegExp) => RegExpExecArray[]

const blank = (bytes: Uint8Array, all: FindAll, pattern: RegExp): boolean => {
  const found = all(pattern)
  found.forEach(({0: {length}, index}) => bytes.fill(0x20, index, index + length))
  return found.length > 0
}

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.length)

/** What stands before a place and says how to read it is no longer. */
const BEFORE = 16
/** Where the EXIF that begins at `start` ends. What comes after can be the picture. */
const exifEnd = (bytes: Uint8Array, text: string, start: number): number => {
  if (start === 0) return bytes.length // a raw photo
  const before = text.slice(Math.max(0, start - BEFORE), start)
  const sized = SIZED.find(({before: pattern}) => pattern.test(before))
  if (!sized) return start + MAX_EXIF
  const view = viewOf(bytes)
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

const entriesOf = (view: DataView, list: number, little: boolean) => Array.from({length: view.getUint16(list, little)}, (_, i) => list + 2 + i * ENTRY)

/** More pages than anyone scans into one file. */
const MAX_LISTS = 1000
/** Lists in real files are a good deal shorter. */
const MAX_ENTRIES = 512
/** The entries of all lists in a TIFF file, each of which says where the next one is. A wrong number there is
 *  common and no harm: programs stop at it. */
const allEntries = (view: DataView, little: boolean): number[] => {
  const first = view.getUint32(4, little)
  const all = entriesOf(view, first, little)
  const seen = new Set([first])
  let end = first + 2 + all.length * ENTRY
  while (seen.size < MAX_LISTS) {
    const next = end + 4 <= view.byteLength ? view.getUint32(end, little) : 0
    const count = next > 0 && next + 2 <= view.byteLength ? view.getUint16(next, little) : 0
    end = next + 2 + count * ENTRY
    if (seen.has(next) || count === 0 || count > MAX_ENTRIES || end > view.byteLength) break
    seen.add(next)
    all.push(...entriesOf(view, next, little))
  }
  return all
}

interface Span {
  from: number
  to: number
}
interface GpsList extends Span {
  /** Those that don't fit into the list. `entry` is where it says where they are. */
  values: (Span & {entry: number})[]
}
/** Throws if any of it makes no sense, before anything is changed: a wrong number in there must not lead to
 *  writing over the picture. */
const findGps = (exif: Uint8Array): GpsList[] => {
  const view = viewOf(exif)
  const little = view.getUint8(0) === 0x49
  const found: GpsList[] = []
  const lists = allEntries(view, little).filter(entry => view.getUint16(entry, little) === GPS_TAG).map(entry => view.getUint32(entry + 8, little))
  for (const list of new Set(lists)) {
    if (list === 0) continue
    const values = entriesOf(view, list, little)
    if (values.length > MAX_VALUES) throw new Error('That is no list of GPS values.')
    if (!values.length) continue
    const gps: GpsList = {from: list, to: list + 2 + values.length * ENTRY, values: []}
    for (const value of values) {
      const size = (TYPE_SIZE[view.getUint16(value + 2, little)] ?? 0) * view.getUint32(value + 4, little)
      if (size <= 4) continue // it stands in the entry itself
      const at = view.getUint32(value + 8, little)
      if (size > MAX_VALUE_SIZE || at + size > exif.length) throw new Error('That is no GPS value.')
      gps.values.push({entry: value, from: at, to: at + size})
    }
    found.push(gps)
  }
  return found
}

const blankGps = (exif: Uint8Array): boolean => {
  const found = findGps(exif)
  found.flatMap(list => [list, ...list.values]).forEach(({from, to}) => exif.fill(0, from, to))
  return found.length > 0
}

const TIFF_HEAD = 8
const LONG = 4
const LATITUDE = 2
/** North or south and so on, the numbers, and the height. The others say when it was, or anything at all. */
const PLACE_TAGS = [0, 1, LATITUDE, 3, 4, 5, 6]
/** EXIF that says nothing but the place in `exif`. Null if there's none. */
const onlyPlace = (exif: Uint8Array): Uint8Array<ArrayBuffer> | null => {
  const from = viewOf(exif)
  const little = exif[0] === 0x49
  for (const {from: list, values} of findGps(exif)) {
    const entries = PLACE_TAGS.flatMap(tag => entriesOf(from, list, little).find(entry => from.getUint16(entry, little) === tag) ?? [])
    if (!entries.some(entry => from.getUint16(entry, little) === LATITUDE)) continue
    const listAt = TIFF_HEAD + 2 + ENTRY + 4
    let end = listAt + 2 + entries.length * ENTRY + 4
    const outside = entries.map(entry => values.find(value => value.entry === entry))
    const made = new Uint8Array(end + outside.reduce((sum, value) => sum + (value ? value.to - value.from : 0), 0))
    const view = new DataView(made.buffer)
    made.set(exif.subarray(0, TIFF_MARK))
    view.setUint32(TIFF_MARK, TIFF_HEAD, little)
    view.setUint16(TIFF_HEAD, 1, little)
    view.setUint16(TIFF_HEAD + 2, GPS_TAG, little)
    view.setUint16(TIFF_HEAD + 4, LONG, little)
    view.setUint32(TIFF_HEAD + 6, 1, little)
    view.setUint32(TIFF_HEAD + 10, listAt, little)
    view.setUint16(listAt, entries.length, little)
    entries.forEach((entry, i) => {
      const [at, value] = [listAt + 2 + i * ENTRY, outside[i]]
      made.set(exif.subarray(entry, entry + ENTRY), at)
      if (!value) return
      view.setUint32(at + 8, end, little)
      made.set(exif.subarray(value.from, value.to), end)
      end += value.to - value.from
    })
    return made
  }
  return null
}

/** The boxes below are small. A size beyond this means that the picture has the same four
 *  letters by chance, which happens in files as large as raw photos. */
const MAX_BOX = 4096

/** The boxes that begin with `name`, from their name on. */
const boxesOf = (bytes: Uint8Array, all: FindAll, name: RegExp, smallest: number): Uint8Array[] => {
  const view = viewOf(bytes)
  return all(name).flatMap(({index}) => {
    const size = index >= 4 ? view.getUint32(index - 4) : 0
    return size >= smallest && size <= MAX_BOX && index - 4 + size <= bytes.length ? [bytes.subarray(index, index - 4 + size)] : []
  })
}

/** Another way videos have: a box of its own, with the place as numbers (`loci`, from 3GPP). It
 *  becomes a box of nothing. */
const blankPlaceBoxes = (bytes: Uint8Array, all: FindAll): boolean => {
  const boxes = boxesOf(bytes, all, /loci/g, 28)
  boxes.forEach(box => {
    box.fill(0)
    box.set(new TextEncoder().encode('free'))
  })
  return boxes.length > 0
}

/** Raw photos from Canon (CR3) have a TIFF file of nothing but GPS values. Without a place it holds only
 *  the version of the list. Otherwise it gets an empty one. */
const blankCanonLists = (bytes: Uint8Array, all: FindAll): boolean =>
  boxesOf(bytes, all, /CMT4(?=II\*\0|MM\0\*)/g, 20).filter(box => {
    const tiff = box.subarray(4)
    const view = viewOf(tiff)
    const little = view.getUint8(0) === 0x49
    try {
      if (entriesOf(view, view.getUint32(4, little), little).every(entry => view.getUint16(entry, little) === 0)) return false
    } catch {
      // Then it isn't known what it says, and nothing else is in there.
    }
    tiff.fill(0, TIFF_MARK)
    view.setUint32(4, TIFF_HEAD, little)
    return true
  }).length > 0

/** ffmpeg writes two places as one value, with a semicolon between them. */
const isBlank = (value: Uint8Array) => /^[\0\s;]*$/.test(asText(value))
/** Lists of boxes, each with its size first. */
const eachBox = (bytes: Uint8Array, most = Infinity): Uint8Array[] => {
  const [view, found] = [viewOf(bytes), [] as Uint8Array[]]
  for (let at = 0; at + 8 <= bytes.length && found.length < most;) {
    const size = view.getUint32(at)
    if (size < 8 || at + size > bytes.length) break
    found.push(bytes.subarray(at, at + size))
    at += size
  }
  return found
}
const nameOf = (box: Uint8Array) => asText(box.subarray(4, 8))
/** Where the value begins in a box “data”: after the size, the name, a kind and a country. */
const DATA_HEAD = 16
/** What the names say comes right after them, or after something small. */
const NEXT = 4
const PLACE_KEY = /location\.iso6709|(?:^|[.:])location(?:-\w+)?$|latitude|longt?itude|gps/i

/** Whether a value that is about the place by its name still says something once the coordinates are out. Then they were
 *  written in a way that isn't known here. */
const isPlaceLeft = (bytes: Uint8Array, all: FindAll): boolean => {
  const isLeftInXyz = boxesOf(bytes, all, /[\xa9@]xyz/g, 8).some(box => {
    const inside = box.subarray(4)
    // Without a box of its own, the value comes after its length and a language.
    return !isBlank(inside.subarray(nameOf(inside) === 'data' ? DATA_HEAD : 4))
  })
  return isLeftInXyz || boxesOf(bytes, all, /keys/g, 12).some(keys => {
    const places = eachBox(keys.subarray(12)).flatMap((key, i) => (PLACE_KEY.test(asText(key.subarray(8))) ? [i + 1] : []))
    if (!places.length) return false
    const values = eachBox(bytes.subarray(keys.byteOffset - bytes.byteOffset + keys.length), NEXT).find(box => nameOf(box) === 'ilst')
    // Each value has the number of its name where other boxes have a name.
    return !values || eachBox(values.subarray(8)).some(value =>
      places.includes(viewOf(value).getUint32(4)) && eachBox(value.subarray(8)).some(data => !isBlank(data.subarray(DATA_HEAD))))
  })
}

/** What can say where the camera was all along. It stays, because it's among the sound and pictures or can't be read. */
const TELEMETRY = new RegExp([
  // Tracks of GoPro, Sony, DJI, dashcams, Parrot and others. Android phones write some of the last kind that are about how the
  // phone moved, or which picture is the photo.
  String.raw`\0\0[^]{2}(?:gpmd|camm|rtmd|djmd|RVMI|mett(?![^]{8}[^\0]{0,40}\0application/(?:meta|arcore-[\w-]+|(?:microvideo|motionphoto)-[\w-]+)\0))`,
  // An iPhone's, if it's about the place.
  String.raw`keydmdta[\w.-]{0,80}location`,
  // Boxes and other parts from dashcams, and lines as a receiver writes them.
  String.raw`\0[^]{3}gps[ 0]`, 'freeGPS ', 'GPSDATA--', 'LIGOGPSINFO', String.raw`\$G[NP](?:RMC|GGA),`,
  // Nikon's list, if the latitude is in it.
  String.raw`NCTG[^]{0,${MAX_BOX}}\x01\x20\0\x02`,
  // The end of a file from Insta360.
  '8db42d694ccc418790edff439fe026bf',
].join('|'))
/** Some drones write it as subtitles. Chapters are the same kind of track. */
const TEXT_TRACK = /hdlr[^]{8}(?:text|sbtl|subt|clcp|subp)/

interface Look {
  found: boolean
  /** There may be a place that can't be read, so it's still there. */
  unclear: boolean
  hasTextTrack: boolean
}

/** Overwrites every place in `bytes` that begins before `until`. Photos and videos get the same, because phones put
 *  short videos into photos, and editors put EXIF into videos. What this finds or asks about has to have one of the
 *  marks in `placeMarks.ts`. The lines of a drawing (SVG) look like coordinates. */
const blankPlaces = (bytes: Uint8Array, {until = bytes.length, isDrawing = false} = {}): Look => {
  const text = asText(bytes)
  const all: FindAll = pattern => [...text.matchAll(pattern)].filter(({index}) => index < until)
  let [found, unclear] = [false, TELEMETRY.test(text)]
  for (const {index, 0: {length}} of all(EXIF)) {
    const start = index + length
    try {
      found = blankGps(bytes.subarray(start, exifEnd(bytes, text, start))) || found
    } catch {
      // It can't be read here, but might be elsewhere. Without its mark nothing can, which would
      // cost a raw photo everything.
      if (start === 0) unclear = true
      else {
        bytes.fill(0, start, start + TIFF_MARK)
        found = true
      }
    }
  }
  found = [found, blank(bytes, all, XMP), !isDrawing && blank(bytes, all, COORDINATES), blankPlaceBoxes(bytes, all), blankCanonLists(bytes, all)].includes(true)
  const isLeft = all(LEFT_OVER).some(({index}) => bytes[index] !== 0x20) || isPlaceLeft(bytes, all)
  return {found, unclear: unclear || isLeft, hasTextTrack: TEXT_TRACK.test(text)}
}

/** `parts` is null if no place was found. */
interface Cleaned {
  parts: BlobPart[] | null
  unclear: boolean
}

/** Cleans something that was unpacked from a PNG. */
const cleanUnpacked = (bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> => {
  const copy = bytes.slice()
  const {found, unclear} = blankPlaces(copy)
  if (unclear) throw new Error('That can’t be read.')
  return found ? copy : bytes
}

/** ImageMagick and others write what a camera said as hexadecimal numbers, after a kind and a length. */
const PROFILE_HEAD = /^\n?[^\n]*\n *\d+\n/
const cleanText: PngChanges['text'] = (keyword, text) => {
  if (/gps|latitude|longt?itude|^geo:/i.test(keyword)) return null
  if (!keyword.startsWith('Raw profile type')) return cleanUnpacked(text)
  const profile = asText(text)
  const [head] = PROFILE_HEAD.exec(profile) ?? []
  const numbers = profile.slice(head?.length)
  const digits = numbers.replace(/\s/g, '')
  if (!head || digits.length % 2 || /[^\da-f]/i.test(digits)) throw new Error('That is no profile.')
  const bytes = Uint8Array.from({length: digits.length / 2}, (_, i) => parseInt(digits.slice(i * 2, i * 2 + 2), 16))
  const cleaned = cleanUnpacked(bytes)
  if (cleaned === bytes) return text
  // Into the same places, between the same line ends.
  let next = 0
  const cleanedDigits = Array.from(cleaned, byte => byte.toString(16).padStart(2, '0')).join('')
  return new TextEncoder().encode(head + numbers.replace(/[\da-f]/gi, () => cleanedDigits[next++]))
}

/** No photo is that large, raw ones included. A phone may not have the memory. */
const MOST_READ = 2 ** 28
const isSvg = ({type}: Blob) => type === 'image/svg+xml'
const fromPicture = async (file: Blob): Promise<Cleaned> => {
  if (file.size > MOST_READ) return {parts: null, unclear: true}
  const bytes = new Uint8Array(await file.arrayBuffer())
  let unclear = false
  const overwrite = (part: Uint8Array) => {
    const look = blankPlaces(part, {isDrawing: isSvg(file)})
    unclear ||= look.unclear || look.hasTextTrack
    return look.found
  }
  if (!isPng(bytes)) return {parts: overwrite(bytes) ? [bytes] : null, unclear}
  const {parts, unread} = await changePng(bytes, {overwrite, text: cleanText})
  return {parts, unclear: unclear || unread}
}

/** How much of a video is read at once. */
export const PIECE = 2 ** 22
/** What begins in the last of a piece is left for the next one, or it could be cut off. EXIF is the longest. */
export const LAST = 2 ** 17

/** Looks through all of it, the pictures and sound as well: programs that save while they record leave what was
 *  the beginning of the file in there. */
const fromVideo = async (file: Blob, isSound: boolean, signal?: AbortSignal): Promise<Cleaned> => {
  const parts: BlobPart[] = []
  let [found, unclear, hasTextTrack] = [false, false, false]
  /** The end of the last piece, with what was overwritten there. `isNew` if that's so. */
  let [kept, isNew] = [new Uint8Array(), false]
  for (let at = 0; at < file.size; at += PIECE) {
    signal?.throwIfAborted()
    const bytes = joined(kept, new Uint8Array(await file.slice(at, at + PIECE).arrayBuffer()))
    const until = at + PIECE < file.size ? bytes.length - LAST : bytes.length
    const look = mayTellPlace(bytes) ? blankPlaces(bytes, {until}) : null
    const [from, start] = [at === 0 ? 0 : BEFORE, at - kept.length]
    // As a blob, so that the browser needn't keep it in memory.
    parts.push(look?.found || isNew ? new Blob([bytes.subarray(from, until)]) : file.slice(start + from, start + until))
    found ||= !!look?.found
    unclear ||= !!look?.unclear
    hasTextTrack ||= !!look?.hasTextTrack
    ;[kept, isNew] = [bytes.slice(until - BEFORE), !!look?.found]
  }
  // No camera writes a file with nothing but sound, so there it's chapters.
  if (hasTextTrack) unclear ||= !isSound || await mentionsPlace(file, signal)
  return {parts: found ? parts : null, unclear}
}

/** Each is long enough that it isn't among the pictures by chance, as “gps” is about every two megabytes. */
const PLACE = new RegExp(`${COORDINATES.source}|location|geo:(?:lat|long)|gps[ _-]?(?:lat|lon|pos|coord)|gps ?\\((?:-?\\d{1,3}[.,]\\d|[ewns]: ?-?\\d)|latitude|longt?itude`, 'i')
/** What's compressed in MKV, such as subtitles. Leaving out what all pictures of a track begin with (3) counts as that too, and
 *  is no harm. In what's called latin1, \u20ac is 0x80. */
const COMPRESSED = new RegExp(String.raw`m\u20ac[^]{1,8}b@[^]{1,30}P4(?![^]{1,12}BT\x81\x03)`)
/** For WebM, which browsers record the screen in, and MKV. No camera writes them, but a program that makes one from a phone's
 *  video takes the place along in plain words. */
const mentionsPlace = async (file: Blob, signal?: AbortSignal): Promise<boolean> => {
  for (let at = 0; at < file.size; at += PIECE) {
    signal?.throwIfAborted()
    const bytes = new Uint8Array(await file.slice(at, at + PIECE + LAST).arrayBuffer())
    const text = asText(bytes)
    if (PLACE.test(text) || COMPRESSED.test(text)) return true
    // A photo can have come along as well.
    const look = mayTellPlace(bytes) ? blankPlaces(bytes, {until: PIECE}) : null
    if (look?.found || look?.unclear) return true
  }
  return false
}

/** How the pictures begin that achat can look through: JPEG, PNG, GIF, WebP, BMP, icons, HEIC with AVIF and
 *  Canon's CR3, and raw photos. */
const PICTURES = /^(?:\xff\xd8|[^]PNG|GIF8|RIFF[^]{4}WEBP|BM|\0\0[^\0]\0|[^]{4}ftyp)/
/** Beginnings that no other file has, for when neither the browser nor the name says that it's a picture. */
const SURELY_PICTURE = /^(?:\xff\xd8\xff|[^]PNG\r\n|RIFF[^]{4}WEBP|[^]{4}ftyp(?:hei|hev|mi[fa]|msf1|avi[fs]|1pic))/
/** Most raw photos are TIFF, a few with a mark of their own. Fujifilm's have a whole JPEG inside. */
const RAW = /^(?:II\*\0|MM\0\*|IIR[OS]|MMOR|IIU\0|FUJIFILMCCD-RAW|[^]{4}ftypcrx )/
/** Pictures that can say where they were taken, but not in a way that's known here: Photoshop, Sigma, Minolta,
 *  old ones from Canon, very large TIFF, JPEG XR, JPEG XL and JPEG 2000. */
const UNREAD = /^(?:8BPS|FOVb|\0MR[IM]|II[^]\0\0\0HEAP|II[\xbc+]|MM\0\+|\0\0\0[^](?:JXL|jP) )/
const VIDEO_BOX = 'moov|moof|mdat|free|skip|wide|pnot|uuid|udta|meta|styp|sidx'
/** The boxes that MP4 and MOV begin with. */
const VIDEO = new RegExp(`^[^]{4}(?:ftyp|${VIDEO_BOX})`)
/** Those that no other file begins with: “free” can be a word, after its length. */
const SURELY_VIDEO = new RegExp(String.raw`^(?:[\0-\x1f][^]{3}(?:ftyp|moov|mdat)|\0{3}\x08wide)`)
/** From 512 MB on, the size before it can be letters too. */
const LARGE_VIDEO = /^[^]{4}(?:ftyp|moov|mdat)/
/** No text is that large. Less than 512 MB, because the file can have been cut off. */
const LARGE = 2 ** 26
const MATROSKA = /^[^]E\xdf\xa3/
/** AVI, WMV, FLV, MPG, and what camcorders write (MTS), which repeats a mark in each packet of 188 bytes,
 *  in some with four more before it. Text has no zeros. */
const UNREAD_VIDEO = new RegExp(String.raw`^(?!GIF8)(?:RIFF[^]{4}AVI |0&\xb2u|FLV\x01|\0\0\x01\xba|(?=[^]{0,187}\0)(?:[^]{4}(?:G[^]{191}){2}|(?:G[^]{187}){2})G)`)
/** No pictures, whatever the file is called. An HEIC can say that it's of a kind videos are too, but then lists its own after it. */
const NO_PICTURE = new RegExp(String.raw`${MATROSKA.source}|${UNREAD_VIDEO.source}|^[^]{4}(?:${VIDEO_BOX}|ftyp(?:iso|mp4|avc1|M4V|3g|qt |MSNV|XAVC))(?![^]{0,200}(?:mi[fa]|msf1|hei|hev|avi[fs]))`)
const SOUND = /^[^]{4}ftypM4[AB] /
const HEAD = 512
const PICTURE_NAMES = /\.(?:jpe?g|hei[cf]s?|webp|avif|png|gif|tiff?|dng|cr[23w]|nef|arw|raf|orf|rw[2l]|x3f|mrw|psd|jxl|jp2)$/i
const VIDEO_NAMES = /\.(?:mp4|mov|m4v|3gp|3g2|wmv|asf|mpe?g|flv|mxf|ogv)$/i

const NOTHING: Cleaned = {parts: null, unclear: false}
const lookOnce = async (file: File, signal?: AbortSignal): Promise<Cleaned> => {
  const head = asText(new Uint8Array(await file.slice(0, HEAD).arrayBuffer()))
  signal?.throwIfAborted()
  // Browsers and file apps don't know every kind of file, HEIC among them. And for some a file with TypeScript is video/mp2t.
  const known = /^(image|video)\/(?!mp2t)/.test(file.type)
  const is = (kind: string, names: RegExp) => (known ? file.type.startsWith(kind) : names.test(file.name))
  const begins = (...marks: RegExp[]) => marks.some(mark => mark.test(head))
  // How it begins comes first: a photo can be called a video, and a place in it is where a video has its pictures.
  const isPicture = begins(SURELY_PICTURE, RAW) || (is('image/', PICTURE_NAMES) && !begins(NO_PICTURE))
  const isVideo = !isPicture && (is('video/', VIDEO_NAMES) || is('image/', PICTURE_NAMES) || begins(SURELY_VIDEO, MATROSKA, UNREAD_VIDEO)
    || (file.size > LARGE && begins(LARGE_VIDEO)))
  if (isVideo) {
    if (begins(MATROSKA)) return {parts: null, unclear: await mentionsPlace(file, signal)}
    return begins(VIDEO) ? fromVideo(file, begins(SOUND), signal) : {parts: null, unclear: file.size > 0}
  }
  if (!isPicture && !begins(UNREAD)) return NOTHING
  const {parts, unclear} = await fromPicture(file)
  const readable = PICTURES.test(head) || RAW.test(head) || isSvg(file)
  return {parts, unclear: unclear || !readable}
}

/** Only a file that was made for it needs more. */
const MOST_LOOKS = 50

interface WithoutPlace {
  /** The same file if no place was found in it. */
  file: File
  /** It may still say so. */
  unclear: boolean
}
const search = async (file: File, signal?: AbortSignal): Promise<WithoutPlace> => {
  let cleaned = file
  // Again until nothing is found: in a broken file, what was overwritten can bring another one to light.
  for (let looks = 0; looks < MOST_LOOKS; looks++) {
    const {parts, unclear} = await lookOnce(cleaned, signal)
    if (!parts) return {file: cleaned, unclear}
    cleaned = new File(parts, file.name, {type: file.type, lastModified: file.lastModified})
  }
  return {file: cleaned, unclear: true}
}

/** What was found, for as long as somebody has the file: it's asked for when the file is picked, and again when it's sent.
 *  When a file changes on the device, a `File` picked before can't be read any more (tried in Chromium and WebKit). */
const searched = new WeakMap<File, Promise<WithoutPlace>>()
/** Looks through the file only the first time. Rejects when `signal` aborts, for whoever else waits for the same as well. */
export const takeOutLocation = (file: File, signal?: AbortSignal): Promise<WithoutPlace> => {
  const known = searched.get(file)
  if (known) return known
  const searching = search(file, signal)
  searched.set(file, searching)
  searching.catch(() => searched.delete(file))
  return searching
}

const JPEG = /^\xff\xd8/
const JFIF = /^\xff\xd8\xff\xe0/
/** Writes the place in `photo` into `jpeg`, which was drawn from it. The same `jpeg` if there's none that can be read. */
export const withPlaceOf = async (photo: File, jpeg: File): Promise<File> => {
  const [from, picture] = (await Promise.all([photo, jpeg].map(file => file.arrayBuffer()))).map(bytes => new Uint8Array(bytes))
  const text = asText(from)
  const [place] = [...text.matchAll(EXIF)].flatMap(({index, 0: {length}}) => {
    const start = index + length
    try {
      return onlyPlace(from.subarray(start, exifEnd(from, text, start))) ?? []
    } catch {
      return []
    }
  })
  if (!place || !JPEG.test(asText(picture.subarray(0, 2)))) return jpeg
  const mark = new TextEncoder().encode('Exif\0\0')
  const size = 2 + mark.length + place.length
  // Some programs want what a drawn JPEG begins with to stay first.
  const at = JFIF.test(asText(picture.subarray(0, 4))) ? 4 + new DataView(picture.buffer).getUint16(4) : 2
  return new File([picture.subarray(0, at), Uint8Array.of(0xff, 0xe1, size >> 8, size & 0xff), mark, place, picture.subarray(at)], jpeg.name, {type: jpeg.type, lastModified: jpeg.lastModified})
}

export const withoutLocation = async (file: File): Promise<File> => (await takeOutLocation(file)).file
export const hasLocation = async (file: File): Promise<boolean> => await withoutLocation(file) !== file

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
    look: async (file, signal) => {
      const {file: cleaned, unclear} = await takeOutLocation(file, signal)
      return unclear ? 'unclear' : cleaned === file ? 'none' : 'known'
    },
    isKept,
    keep: async (roomId, keep) => {
      const choice: Choice = {keep, id: crypto.randomUUID(), before: read(roomId), savedAt: null}
      ids.add(choice.id)
      chosen.set(roomId, choice)
      await save(roomId, choice)
    },
  }
}
