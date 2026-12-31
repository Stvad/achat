// EXIF: where a photo has it, and the place in it, which is overwritten in place as in `placeInFile.ts`.

/** EXIF is a small TIFF file. It's the whole file in raw photos, some of which have a mark of their own
 *  (Olympus, Panasonic). In others one of these stands before it: a mark, in WebP a mark and four bytes of
 *  size, in some HEIC nothing but an offset of zero, in videos from Ricoh the name of a box. */
export const EXIF = /(?:^|\0{4}|Exif\0\0|eXIf|RMKN|EXIF[^]{4})(?=II\*\0|MM\0\*)|^(?=IIR[OS]|MMOR|IIU\0)/g
export const TIFF_MARK = 4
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

export const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.length)

/** What stands before a place and says how to read it is no longer. */
export const BEFORE = 16
/** Where the EXIF that begins at `start` ends. What comes after can be the picture. */
export const exifEnd = (bytes: Uint8Array, text: string, start: number): number => {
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

export const entriesOf = (view: DataView, list: number, little: boolean) => Array.from({length: view.getUint16(list, little)}, (_, i) => list + 2 + i * ENTRY)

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

export const blankGps = (exif: Uint8Array): boolean => {
  const found = findGps(exif)
  found.flatMap(list => [list, ...list.values]).forEach(({from, to}) => exif.fill(0, from, to))
  return found.length > 0
}

export const TIFF_HEAD = 8
const [TEXT, LONG] = [2, 4]
const LATITUDE = 2
/** North or south and so on, the numbers, and the height. The others say when it was, or anything at all. */
const PLACE_TAGS = [0, 1, LATITUDE, 3, 4, 5, 6]
const CAMERA_TAG = 0x8769
/** When it was taken, and in which time zone. Written as anything else, it isn't taken along. */
const DATE_TAGS = [{tag: 0x9003, size: 20, is: /^\d{4}(?::\d\d){2} \d\d(?::\d\d){2}\0$/}, {tag: 0x9011, size: 7, is: /^[+-]\d\d:\d\d\0$/}]

/** Some entries of a list. `value` is set for what doesn't stand in the entry itself. */
interface Part {
  /** Which entry leads to the list. */
  tag: number
  entries: {at: number; value: Pick<Span, 'from' | 'to'> | undefined}[]
}
const placeIn = (exif: Uint8Array): Part | null => {
  const view = viewOf(exif)
  const little = exif[0] === 0x49
  for (const {from: list, values} of findGps(exif)) {
    const entries = PLACE_TAGS.flatMap(tag => entriesOf(view, list, little).find(entry => view.getUint16(entry, little) === tag) ?? [])
    if (entries.some(entry => view.getUint16(entry, little) === LATITUDE)) return {tag: GPS_TAG, entries: entries.map(at => ({at, value: values.find(({entry}) => entry === at)}))}
  }
  return null
}
const dateIn = (exif: Uint8Array): Part | null => {
  const view = viewOf(exif)
  const little = exif[0] === 0x49
  const camera = allEntries(view, little).find(entry => view.getUint16(entry, little) === CAMERA_TAG)
  if (camera === undefined) return null
  const all = entriesOf(view, view.getUint32(camera + 8, little), little)
  const entries = DATE_TAGS.flatMap(({tag, size, is}) => {
    const at = all.find(entry => view.getUint16(entry, little) === tag)
    if (at === undefined || view.getUint16(at + 2, little) !== TEXT || view.getUint32(at + 4, little) !== size) return []
    const from = view.getUint32(at + 8, little)
    return is.test(String.fromCharCode(...exif.subarray(from, from + size))) ? [{at, value: {from, to: from + size}}] : []
  })
  return entries.length ? {tag: CAMERA_TAG, entries} : null
}
const orNull = <Found>(find: () => Found): Found | null => {
  try {
    return find()
  } catch {
    return null // it makes no sense
  }
}

/** EXIF that says nothing but where and when, as `exif` does. Null if that says neither. */
export const onlyPlaceAndDate = (exif: Uint8Array): {said: Uint8Array<ArrayBuffer>; hasPlace: boolean} | null => {
  const place = orNull(() => placeIn(exif))
  const parts = [orNull(() => dateIn(exif)), place].filter(part => part !== null) // in the order of their tags
  if (!parts.length) return null
  const little = exif[0] === 0x49
  const listSize = (count: number) => 2 + count * ENTRY + 4
  const even = ({from, to}: Pick<Span, 'from' | 'to'>) => to - from + (to - from) % 2 // where a value begins has to be
  const lists = parts.reduce<number[]>((at, {entries}) => [...at, at.at(-1)! + listSize(entries.length)], [TIFF_HEAD + listSize(parts.length)])
  let end = lists.at(-1)!
  const made = new Uint8Array(end + parts.flatMap(({entries}) => entries).reduce((sum, {value}) => sum + (value ? even(value) : 0), 0))
  const view = new DataView(made.buffer)
  made.set(exif.subarray(0, TIFF_MARK))
  view.setUint32(TIFF_MARK, TIFF_HEAD, little)
  view.setUint16(TIFF_HEAD, parts.length, little)
  parts.forEach(({tag, entries}, i) => {
    const [pointer, list] = [TIFF_HEAD + 2 + i * ENTRY, lists[i]]
    view.setUint16(pointer, tag, little)
    view.setUint16(pointer + 2, LONG, little)
    view.setUint32(pointer + 4, 1, little)
    view.setUint32(pointer + 8, list, little)
    view.setUint16(list, entries.length, little)
    entries.forEach(({at: entry, value}, j) => {
      const at = list + 2 + j * ENTRY
      made.set(exif.subarray(entry, entry + ENTRY), at)
      if (!value) return
      view.setUint32(at + 8, end, little)
      made.set(exif.subarray(value.from, value.to), end)
      end += even(value)
    })
  })
  return {said: made, hasPlace: place !== null}
}
