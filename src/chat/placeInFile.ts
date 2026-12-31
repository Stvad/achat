import {BEFORE, blankGps, entriesOf, EXIF, exifEnd, onlyPlaceAndDate, TIFF_HEAD, TIFF_MARK, viewOf} from './exif'
import {mayTellPlace} from './placeMarks'
import {asText, changePng, isPng, joined, type PngChanges} from './pngText'

// Everything here is overwritten in place. Nothing moves, so the rest of the file stays valid
// without having to be understood.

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
  const withEnd = [
    String.raw`[+-]\d{2,6}(?:\.\d+[+-]\d{1,7}(?:\.\d+)?|[+-]\d{1,7}\.\d+)${rest}`,
    String.raw`[+-](?:\d\d){1,3}[+-]\d(?:\d\d){1,3}${rest}`,
  ]
  const withoutEnd = String.raw`[+-]\d{2}\.\d+[+-]\d{3}\.\d+`
  const all = [...withEnd, withoutEnd].join('|')
  // What follows can be the height or the next place. Taken for a height, half of that place would stay.
  return new RegExp(String.raw`${all}(?:(?!${all})[+-]\d+(?:\.\d+)?)?`, 'g')
})()

/** Everything in some bytes that a pattern finds. */
type FindAll = (pattern: RegExp) => RegExpExecArray[]

const blank = (bytes: Uint8Array, all: FindAll, pattern: RegExp): boolean => {
  const found = all(pattern)
  found.forEach(({0: {length}, index}) => bytes.fill(0x20, index, index + length))
  return found.length > 0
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
/** EXIF that says nothing but where and when `photo` was taken. Null if neither can be read. */
export const placeAndDateOf = async (photo: File): Promise<Uint8Array<ArrayBuffer> | null> => {
  const from = new Uint8Array(await photo.arrayBuffer())
  const text = asText(from)
  const all = [...text.matchAll(EXIF)].flatMap(({index, 0: {length}}) => {
    const start = index + length
    return onlyPlaceAndDate(from.subarray(start, exifEnd(from, text, start))) ?? []
  })
  return (all.find(({hasPlace}) => hasPlace) ?? all[0])?.said ?? null
}
/** Writes that into `jpeg`, which was drawn from the photo. */
export const sayPlaceAndDate = async (jpeg: File, said: Uint8Array<ArrayBuffer>): Promise<File> => {
  const picture = new Uint8Array(await jpeg.arrayBuffer())
  if (!JPEG.test(asText(picture.subarray(0, 2)))) return jpeg
  const mark = new TextEncoder().encode('Exif\0\0')
  const size = 2 + mark.length + said.length
  // Some programs want what a drawn JPEG begins with to stay first.
  const at = JFIF.test(asText(picture.subarray(0, 4))) ? 4 + new DataView(picture.buffer).getUint16(4) : 2
  return new File([picture.subarray(0, at), Uint8Array.of(0xff, 0xe1, size >> 8, size & 0xff), mark, said, picture.subarray(at)], jpeg.name, {type: jpeg.type, lastModified: jpeg.lastModified})
}

export const withoutLocation = async (file: File): Promise<File> => (await takeOutLocation(file)).file
export const hasLocation = async (file: File): Promise<boolean> => await withoutLocation(file) !== file
