import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {createAnswers, fuzz, mostly, share} from '@/fuzz.testing'
import type {ChatCore} from './core'
import {createLocation, hasLocation, LAST, PIECE, takeOutLocation, withoutLocation, withPlaceOf} from './location'
import {exif, heic, hex, joined, jpeg, latin1, png, pngText, uint32} from './photos.testing'

// Whatever is in a file, taking out the place never fails, never changes the length, and never writes
// outside the parts that say where it was taken. After it, nothing says that any more.

const textOf = (bytes: Uint8Array) => Array.from(bytes, byte => String.fromCharCode(byte)).join('')

const bytesOf = async (file: Blob) => new Uint8Array(await file.arrayBuffer())
const clean = async (bytes: Uint8Array<ArrayBuffer>, type: string) => {
  const file = new File([bytes], 'file', {type})
  const after = await withoutLocation(file)
  return {file, after, bytes: await bytesOf(after)}
}

/** Bytes that no part of a file which says something about a place contains by chance. */
const noise = (maxLength = 60) => fc.uint8Array({maxLength}).map(bytes => bytes.map(byte => byte | 0x80))

// A file made of parts, each with exactly what must be left of it.
interface Part {
  before: Uint8Array
  after: Uint8Array
}
const plain = (bytes: Uint8Array): Part => ({before: bytes, after: bytes})
const joinParts = (all: readonly Part[]): Part => ({before: joined(...all.map(({before}) => before)), after: joined(...all.map(({after}) => after))})

interface Tiff {
  bytes: Uint8Array
  /** The same without its GPS values. */
  cleaned: Uint8Array
  /** The same, but the first value claims to be at `to`. */
  pointingTo(to: number): Uint8Array
}

/** EXIF with a list of GPS values, laid out as cameras do: lists first, then what doesn't fit into them. */
const tiff: fc.Arbitrary<Tiff> = fc.record({
  little: fc.boolean(),
  others: fc.array(fc.nat(0x7fff), {maxLength: 4}),
  /** Kind, type, how many. 5 are fractions, 2 is text, 7 is anything. */
  values: fc.uniqueArray(fc.record({kind: fc.oneof(fc.nat(31), fc.nat(6)), type: fc.constantFrom(2, 5, 7), count: fc.integer({min: 1, max: 4})}), {selector: ({kind}) => kind, minLength: 1, maxLength: 6}),
  secret: fc.uint8Array({minLength: 32, maxLength: 32}).map(bytes => bytes.map(byte => byte | 0x80)),
  gap: noise(12),
}).map(({little, others, values, secret, gap}) => {
  const sizeOf = {2: 1, 5: 8, 7: 1} as Record<number, number>
  const [first, second] = [8, 8 + 2 + (others.length + 1) * 12 + 4 + gap.length]
  const listEnd = second + 2 + values.length * 12
  const room = values.reduce((sum, {type, count}) => sum + sizeOf[type] * count, 0)
  const bytes = new Uint8Array(listEnd + 4 + room + 8).fill(0x81)
  const view = new DataView(bytes.buffer)
  const entry = (at: number, tag: number, type: number, count: number, value: number) => {
    view.setUint16(at, tag, little)
    view.setUint16(at + 2, type, little)
    view.setUint32(at + 4, count, little)
    view.setUint32(at + 8, value, little)
  }
  bytes.set(latin1(little ? 'II*\0' : 'MM\0*'))
  view.setUint32(4, first, little)
  view.setUint16(first, others.length + 1, little)
  others.forEach((tag, i) => entry(first + 2 + i * 12, tag, 3, 1, 7))
  entry(first + 2 + others.length * 12, 0x8825, 4, 1, second)
  view.setUint16(second, values.length, little)
  const places: [from: number, to: number][] = [[second, listEnd]]
  let free = listEnd + 4
  values.forEach(({kind, type, count}, i) => {
    const size = sizeOf[type] * count
    const at = size > 4 ? free : second + 2 + i * 12 + 8
    entry(second + 2 + i * 12, kind, type, count, free)
    const value = secret.slice(0, size)
    bytes.set(value, at)
    if (size <= 4) return
    places.push([at, at + size])
    free += size
  })
  const cleaned = bytes.slice()
  places.forEach(([from, to]) => cleaned.fill(0, from, to))
  const pointingTo = (to: number) => {
    const changed = bytes.slice()
    const [type, pointer] = [second + 2 + 2, second + 2 + 8]
    new DataView(changed.buffer).setUint16(type, 5, little) // a fraction never fits into the entry
    new DataView(changed.buffer).setUint32(pointer, to, little)
    return changed
  }
  return {bytes, cleaned, pointingTo}
})

/** What stands before EXIF of this length in a JPEG. */
const jpegHead = (length: number) => joined(Uint8Array.of(0xff, 0xe1, (length + 8) >> 8, (length + 8) & 255), latin1('Exif\0\0'))

const exifPart = (head: (length: number) => Uint8Array): fc.Arbitrary<Part> =>
  tiff.map(({bytes, cleaned}) => ({before: joined(head(bytes.length), bytes), after: joined(head(bytes.length), cleaned)}))

const digits = (length: number) => fc.array(fc.nat(9), {minLength: length, maxLength: length}).map(all => all.join(''))
const sign = fc.constantFrom('+', '-')
const coordinates = fc.tuple(sign, digits(2), digits(4), sign, digits(3), digits(4), fc.constantFrom('', '+035.2', '-1')).map(
  ([a, lat, latRest, b, long, longRest, height]) => `${a}${lat}.${latRest}${b}${long}.${longRest}${height}/`)
const textPart = (text: fc.Arbitrary<string>): fc.Arbitrary<Part> => text.map(secret => ({before: latin1(secret), after: latin1(' '.repeat(secret.length))}))

const place = fc.oneof(
  exifPart(jpegHead),
  exifPart(length => joined(uint32(length), latin1('eXIf'))), // PNG
  exifPart(length => joined(latin1('EXIF'), uint32(length, true))), // WebP
  textPart(coordinates),
  textPart(digits(3).map(value => ` exif:GPSLatitude="${value},5N"`)),
  textPart(digits(3).map(value => ` drone-dji:GpsLongtitude="${value}.5"`)),
  textPart(digits(3).map(value => `<exif:GPSAltitude>${value}/1</exif:GPSAltitude>`)),
  fc.uint8Array({minLength: 20, maxLength: 60}).map((inside): Part => {
    const size = uint32(inside.length + 8)
    return {before: joined(size, latin1('loci'), inside.map(byte => byte | 0x80)), after: joined(size, latin1('free'), new Uint8Array(inside.length))}
  }),
)
// Noise in between, or one part could be read as belonging to the next.
const parts = fc.array(fc.tuple(fc.oneof(place, noise().map(plain)), fc.constant(plain(Uint8Array.of(0xaa, 0xbb, 0xcc, 0xdd)))).map(joinParts), {minLength: 1, maxLength: 6}).map(joinParts)

const checkPart = async ({before, after}: Part, type: string) => {
  const {file, after: cleaned, bytes} = await clean(Uint8Array.from(before), type)
  const hasPlace = textOf(before) !== textOf(after)
  expect(await hasLocation(file)).toBe(hasPlace)
  expect(bytes).toEqual(after)
  expect(cleaned === file).toBe(!hasPlace)
  expect(await withoutLocation(cleaned)).toBe(cleaned)
}

const box = (type: string) => (inside: Uint8Array) => joined(uint32(inside.length + 8), latin1(type), inside)
/** The size as 1, and the real one after the type. That's how long recordings are written. */
const longBox = (type: string, size?: number) => (inside: Uint8Array) => joined(uint32(1), latin1(type), uint32(0), uint32(size ?? inside.length + 16), inside)
/** With a size that says something else, or that the box goes on to the end (0). */
const claiming = (type: string, size: number) => (inside: Uint8Array) => joined(uint32(size), latin1(type), inside)

fuzz('takes every place out of a photo and changes nothing else', 150, fc.asyncProperty(parts, all => checkPart(all, 'image/jpeg')))

type Wrap = (type: string) => (inside: Uint8Array) => Uint8Array
const boxType = fc.constantFrom('moov', 'udta', 'uuid', 'meta', 'moof', 'mdat', 'free')
/** Any kind of box can say where it was, those with sound and pictures as well. */
const videoBox = (wrap: fc.Arbitrary<Wrap>) => fc.tuple(boxType, wrap, parts).map(([type, wrapped, all]): Part => ({before: wrapped(type)(all.before), after: wrapped(type)(all.after)}))
/** Its size can't be true. */
const brokenBox = fc.tuple(boxType, fc.oneof(
  fc.integer({min: 2, max: 7}).map((size): Wrap => type => claiming(type, size)),
  fc.nat(15).map((size): Wrap => type => longBox(type, size)),
  fc.constantFrom<Wrap>(type => claiming(type, 0x7fffffff), type => longBox(type, 0xffffffff)), // as when it was cut off
), parts).map(([type, wrapped, all]): Part => ({before: wrapped(type)(all.before), after: wrapped(type)(all.after)}))
/** Nothing can follow these, because nobody could tell where it begins. */
const lastBox = fc.oneof(brokenBox, videoBox(fc.constant<Wrap>(type => claiming(type, 0))))
const video = fc.tuple(fc.array(videoBox(fc.constantFrom<Wrap>(box, longBox)), {maxLength: 4}), fc.oneof(lastBox, noise(7).map(plain))).map(([boxes, last]) => joinParts([...boxes, last]))
fuzz('takes every place out of a video and changes nothing else', 150, fc.asyncProperty(video, all => checkPart(all, 'video/mp4')))

// Once achat says that a place is out, it's out. Each of these says it in one of the ways that programs have for it, with the bytes
// that say it. Some of them achat can't read, and then it has to ask.
interface Telling {
  bytes: Uint8Array
  secrets: string[]
}
/** Any four letters of it are too much. */
const piecesOf = (text: string) => Array.from({length: Math.max(1, text.length - 3)}, (_, i) => text.slice(i, i + 4))
const telling = (bytes: Uint8Array, ...secrets: string[]): Telling => {
  secrets.forEach(secret => { if (!textOf(bytes).includes(secret)) throw new Error('That secret isn’t in there.') })
  return {bytes, secrets}
}
const readable = ['+48.8582+002.2945/', '+48.8582+2.2945/', '+48.8582+002.2945', '+48.8582+002.2945+035.000/', '+4851.49+00217.67/', '+485129.5+0021740.2/', '+48.8582+2.2945CRSWGS_84/', '+48+002/', '+4851+00217/']
const unreadable = ['48.8582, 2.2945', 'N48.8582 E2.2945', '+48.8582+2.2945', '48°51\'29\' 2°17\'40\'', '+48.8582 +2.2945/', '+48+2/', [...'+48.8582+002.2945/'].map(letter => `\0${letter}`).join('')]
const valueBox = (value: string) => box('data')(latin1(`\0\0\0\x01\0\0\0\0${value}`))
const xyz = (value: string) => box('\xa9xyz')(latin1(`\0${String.fromCharCode(value.length)}\x15\xc7${value}`))
/** Names, and then what each says. The place is at `at`. */
const keyed = (key: string, value: string, at: number) => {
  const [names, values] = [['make', 'model'], ['Apple', 'iPhone']]
  names.splice(at, 0, key)
  values.splice(at, 0, value)
  return joined(box('keys')(joined(uint32(0), uint32(3), ...names.map(name => box('mdta')(latin1(name))))),
    box('ilst')(joined(...values.map((one, i) => box(textOf(uint32(i + 1)))(valueBox(one))))))
}
const placeKey = fc.constantFrom('com.apple.quicktime.location.ISO6709', 'location', 'location-eng')
const named = fc.tuple(fc.constantFrom(...readable, ...unreadable), placeKey, fc.nat(2), fc.nat(2)).map(([value, key, at, how]) =>
  telling([xyz(value), box('\xa9xyz')(valueBox(value)), keyed(key, value, at)][how], ...piecesOf(value)))
const [north, east] = ['\0\0\0\x30\0\0\0\x01\0\0\0\x33\0\0\0\x01', '\0\0\0\x02\0\0\0\x01\0\0\0\x11\0\0\0\x01']
const sample = (kind: string) => box(kind)(latin1('\0\0\0\0\0\0\0\x01'))
const handler = (kind: string) => box('hdlr')(latin1(`\0\0\0\0\0\0\0\0${kind}${'\0'.repeat(12)}`))
const anywhere: fc.Arbitrary<Telling> = fc.oneof(
  {weight: 4, arbitrary: named},
  {weight: 2, arbitrary: fc.constantFrom(...readable).map(value => telling(latin1(value), ...piecesOf(value)))},
  fc.constantFrom(
    telling(joined(jpegHead(exif.length), exif), north, east),
    telling(joined(uint32(exif.length), latin1('eXIf'), exif), north, east),
    telling(latin1(' exif:GPSLatitude="48,51.5N" exif:GPSLongitude="2,17.6E"'), ...piecesOf('48,51.5N'), ...piecesOf('2,17.6E')),
    telling(latin1('<exif:GPSLatitude>48,51.5N</exif:GPSLatitude>'), ...piecesOf('48,51.5N')),
    telling(latin1('<exif:GPSLatitude><rdf:value>48,51.5N</rdf:value></exif:GPSLatitude>'), ...piecesOf('48,51.5N')),
    telling(box('loci')(latin1('\0\0\0\0\x15\x47\0\0\0\x02\x4b\x64\0\x30\x5b\x22\0\x23\0\0earth\0\0')), '\0\x02\x4b\x64\0\x30\x5b\x22'),
    ...['gpmd', 'camm', 'rtmd', 'djmd', 'mett', 'gps ', 'gps0', 'RVMI'].map(kind => telling(joined(sample(kind), latin1('48N2E')), '48N2E')),
    ...['text', 'sbtl', 'subt', 'clcp', 'subp'].map(kind => telling(joined(handler(kind), latin1('48N2E')), '48N2E')),
    telling(latin1('48N2E8db42d694ccc418790edff439fe026bf'), '48N2E'),
    telling(latin1('\0\0\x80\0freeGPS 48N2E'), '48N2E'),
  ),
)
/** What a program that saves while it records leaves behind: the beginning of the file, renamed. */
const leftOver = (inside: Uint8Array) => box('hoov')(joined(box('mvhd')(new Uint8Array(100)), handler('vide'), box('udta')(inside)))
const spot = fc.constantFrom<(inside: Uint8Array) => Uint8Array>(box('moov'), box('udta'), box('free'), box('uuid'), box('mdat'), longBox('mdat'),
  inside => box('moov')(box('meta')(inside)), inside => box('mdat')(leftOver(inside)), inside => claiming('mdat', 0x7fffffff)(inside), inside => inside)
const checkTelling = async (file: File, secrets: readonly string[]) => {
  const {file: after, unclear} = await takeOutLocation(file)
  expect(after.size).toBe(file.size)
  if (unclear) return
  const left = Buffer.from(await after.arrayBuffer()).toString('latin1')
  expect(secrets.filter(secret => left.includes(secret))).toEqual([])
}
const nameAndType = fc.constantFrom(['a.mp4', 'video/mp4'], ['a.jpg', 'image/jpeg'], ['a', ''], ['a.m4a', 'audio/mp4'])
fuzz('says that a place is out only once it is, wherever it was in a video', 300, fc.asyncProperty(
  fc.array(fc.tuple(spot, fc.tuple(noise(), anywhere, noise())), {minLength: 1, maxLength: 4}), nameAndType, async (all, [name, type]) => {
    const boxes = all.map(([put, [before, {bytes}, after]]) => put(joined(before, bytes, after)))
    await checkTelling(new File([box('ftyp')(latin1('isom')), ...boxes.map(bytes => Uint8Array.from(bytes))], name, {type}), all.flatMap(([, [, {secrets}]]) => secrets))
  }))
// What's read at once ends there, and what begins in the last of it is looked at with the next.
const START = box('ftyp')(latin1('isom'))
const filler = new Uint8Array(PIECE).fill(0x81)
fuzz('says so also where one part of a video that’s read at once ends', 12, fc.asyncProperty(anywhere, fc.constantFrom(PIECE, PIECE - LAST), share, async ({bytes, secrets}, end, cut) =>
  checkTelling(new File([START, filler.subarray(0, end - START.length + 1 - Math.floor(cut * (bytes.length + 2))), Uint8Array.from(bytes), filler.subarray(0, 1000)], 'a.mp4'), secrets)))

const how = fc.constantFrom('plain', 'compressed', 'compressed, international')
/** What a converter wrote into a PNG, and exactly what must be left of it. */
const pngPart = fc.oneof(
  fc.tuple(fc.constantFrom('Raw profile type exif', 'Raw profile type APP1'), tiff, fc.boolean()).map(([keyword, {bytes, cleaned}, withMark]) => {
    const [before, after] = [bytes, cleaned].map(one => (withMark ? joined(latin1('Exif\0\0'), one) : one)).map(one => `\nexif\n    ${one.length}\n${hex(one)}\n`)
    return {keyword, before, after}
  }),
  fc.tuple(fc.constantFrom('XML:com.adobe.xmp', 'Comment'), fc.string({unit: fc.constantFrom('a', ' ', '<', '=', '1')}), digits(3)).map(([keyword, around, value]) => {
    const secret = `exif:GPSLatitude="${value},5N"`
    return {keyword, before: `${around} ${secret}${around}`, after: `${around} ${' '.repeat(secret.length)}${around}`}
  }),
  digits(3).map(value => ({keyword: 'exif:GPSLatitude', before: `${value}/1`, after: null})),
  fc.string({unit: fc.constantFrom('a', ' ', '<', '=', '1')}).map(text => ({keyword: 'Comment', before: text, after: text})),
)
fuzz('takes every place out of what a PNG says and changes nothing else', 100, fc.asyncProperty(fc.array(fc.tuple(how, pngPart), {maxLength: 5}), async all => {
  const file = png(...await Promise.all(all.map(([way, {keyword, before}]) => pngText(way, keyword, before))))
  const {file: after, unclear} = await takeOutLocation(file)
  expect(unclear).toBe(false)
  expect((await png.texts(after)).map(({keyword, content}) => [keyword, content])).toEqual(all.flatMap(([, {keyword, after: left}]) => (left === null ? [] : [[keyword, left]])))
  expect(after === file).toBe(all.every(([, {before, after: left}]) => before === left))
  expect(await withoutLocation(after)).toBe(after)
}))

// Files that are broken, or made to be. What must hold then is less, but it must always hold.

const pieces = fc.constantFrom('II*\0', 'MM\0*', 'Exif\0\0', 'eXIf', 'EXIF', '\0\0\0\0', '\xff\xe1', '\x88\x25', '\x25\x88', 'loci', '\0\0\0\x20CMT4', 'IIRO', 'IIU\0', 'moov', 'mdat', 'free', '\0\0\0\x1c', '\0\0\0\x01',
  '\0\0..gpmd', 'gps ', '\0\0..mett', 'hdlr', 'text', 'freeGPS ', '\0\0\0\x18\xa9xyz', '\0\0\0\x20keys', '\0\0\0\x14mdtalocation', '\0\0\0\x20ilst', ':latitude', 'geo:lat="', '+4851.4', '-485129.5', '+485.1', '+485129', '+00217/', '+0021740.2/',
  'exif:GPSLatitude="', '<exif:GPSAltitude>', '</exif:GPSAltitude>', '"', '+48.8582+002.2945/', '+48.', '58+002.2').map(latin1)
const soup = fc.array(fc.oneof(pieces, fc.uint8Array({maxLength: 20})), {maxLength: 30}).map(all => joined(...all))
const damage = fc.array(fc.record({at: share, byte: fc.oneof(fc.constantFrom(0, 1, 8, 255), fc.nat(255))}), {maxLength: 12})
const damaged = fc.record({
  bytes: fc.oneof(fc.constantFrom(jpeg.slice(0, 400), heic.slice(0, 1200)), fc.tuple(tiff, noise()).map(([{bytes}, after]) => joined(bytes, after)), parts.map(({before}) => before)),
  damage, cut: fc.option(share), box: fc.option(fc.constantFrom('moov', 'uuid', 'mdat')),
}).map(({bytes, damage: changes, cut, box: type}) => {
  const broken = bytes.slice(0, cut === null ? undefined : Math.floor(cut * bytes.length))
  if (broken.length) changes.forEach(({at, byte}) => { broken[Math.floor(at * broken.length)] = byte })
  return type ? box(type)(broken) : broken
})
const anyType = fc.constantFrom('image/jpeg', 'image/heic', 'image/x-canon-cr3', 'video/mp4', 'video/quicktime')

fuzz('copes with any bytes: same length, and nothing left that it would take out', 300, fc.asyncProperty(fc.oneof(soup, damaged), anyType, async (bytes, type) => {
  const {after, bytes: result} = await clean(bytes, type)
  expect(result.length).toBe(bytes.length)
  expect(await withoutLocation(after)).toBe(after)
}))

// Photos are searched without the quick look that comes first for videos.
fuzz('finds the same in a video as in a photo: the quick look misses nothing', 300, fc.asyncProperty(fc.oneof(soup, damaged, parts.map(({before}) => before)), async bytes => {
  const same = '\x81'.repeat(16)
  const [photo, video] = await Promise.all([[latin1(`\xff\xd8\xff\x81\x81\x81\x81\x81${same}`), 'image/jpeg'] as const, [box('ftyp')(latin1(same)), 'video/mp4'] as const].map(async ([start, type]) => {
    const {file, unclear} = await takeOutLocation(new File([start, Uint8Array.from(bytes)], 'a', {type}))
    return {left: await bytesOf(file.slice(start.length)), unclear}
  }))
  expect(video).toEqual(photo)
}))

fuzz('copes with any damage to a PNG', 200, fc.asyncProperty(how, pngPart, damage, fc.option(share), async (way, {keyword, before}, changes, cut) => {
  const bytes = await bytesOf(png(await pngText(way, keyword, before)))
  const broken = bytes.slice(0, cut === null ? undefined : 8 + Math.floor(cut * (bytes.length - 8)))
  changes.forEach(({at, byte}) => { broken[8 + Math.floor(at * (broken.length - 8))] = byte })
  const {file, unclear} = await takeOutLocation(new File([broken], 'a.png', {type: 'image/png'}))
  expect(await withoutLocation(file)).toBe(file)
  // Whatever can still be read says no place, unless achat said that it can't tell.
  if (!unclear) (await png.texts(file)).forEach(({keyword: one, content}) => expect(`${one} ${content}`).not.toMatch(/GPSLatitude/))
}))

/** Whether a program that reads more than ours could still find a place in this EXIF. */
const mayTellPlace = (exif: Uint8Array): boolean => {
  if (!/^(II\*\0|MM\0\*)/.test(textOf(exif.slice(0, 4)))) return false
  const [view, little] = [new DataView(exif.buffer, exif.byteOffset, exif.length), exif[0] === 0x49]
  try {
    const list = view.getUint32(4, little)
    return Array.from({length: view.getUint16(list, little)}, (_, i) => list + 2 + i * 12).some(entry =>
      view.getUint16(entry, little) === 0x8825 && view.getUint32(entry + 8, little) !== 0 && view.getUint16(view.getUint32(entry + 8, little), little) > 0)
  } catch {
    return true
  }
}

fuzz('leaves no place in broken EXIF, and never changes the picture after it', 300, fc.asyncProperty(
  tiff, damage, fc.option(fc.nat(3000)), fc.uint8Array({minLength: 100, maxLength: 3000}).map(bytes => bytes.map(byte => byte | 0x80)), fc.nat(2), async ({bytes, pointingTo}, changes, beyond, picture, hiddenBehind) => {
    const exif = beyond === null ? bytes.slice() : pointingTo(bytes.length + beyond)
    changes.forEach(({at, byte}) => { exif[Math.floor(at * exif.length)] = byte })
    // Each of these is found, and only without it the next one. Then nothing says any more how long the EXIF is.
    const marks = latin1('II*\0'.repeat(hiddenBehind))
    const {bytes: after} = await clean(joined(jpegHead(marks.length + exif.length), marks, exif, picture), 'image/jpeg')
    if (!hiddenBehind) expect(after.slice(-picture.length)).toEqual(picture)
    // Then what is read goes on into the picture.
    expect(mayTellPlace(after.subarray(10 + marks.length, hiddenBehind ? undefined : 10 + exif.length))).toBe(false)
  }))

/** What each GPS value says, in the order they stand, read with other code than the app's. */
const valuesIn = (exif: Uint8Array): [kind: number, type: number, value: string][] => {
  const [all, end] = [Buffer.from(exif), exif[0] === 0x49 ? 'LE' : 'BE'] as const
  const [short, long] = [(at: number) => all[`readUInt16${end}`](at), (at: number) => all[`readUInt32${end}`](at)]
  const entries = (list: number) => Array.from({length: short(list)}, (_, i) => list + 2 + i * 12)
  const list = long(entries(long(4)).find(entry => short(entry) === 0x8825)! + 8)
  return entries(list).map(entry => {
    const size = {2: 1, 5: 8, 7: 1}[short(entry + 2)]! * long(entry + 4)
    const at = size > 4 ? long(entry + 8) : entry + 8
    return [short(entry), short(entry + 2), all.toString('hex', at, at + size)]
  })
}
fuzz('gives a redrawn photo exactly the place it had, and nothing else about it', 200, fc.asyncProperty(tiff, noise(), noise(), fc.boolean(), async ({bytes}, before, picture, hasStart) => {
  const photo = new File([joined(before, latin1('\0\0\0\0'), bytes)], 'a.heic')
  const start = latin1(hasStart ? '\xff\xd8\xff\xe0\0\x04ab' : '\xff\xd8')
  const drawn = joined(start, latin1('\xff\xdb'), picture)
  const after = await bytesOf(await withPlaceOf(photo, new File([drawn], 'a.jpg')))
  const place = valuesIn(bytes).filter(([kind]) => kind <= 6).sort(([a], [b]) => a - b)
  if (!place.some(([kind]) => kind === 2)) {
    expect(after).toEqual(drawn)
    return
  }
  const end = start.length + 2 + new DataView(after.buffer).getUint16(start.length + 2)
  expect(joined(after.slice(0, start.length), after.slice(end))).toEqual(drawn)
  expect(valuesIn(after.slice(start.length + 10, end))).toEqual(place)
}))

// The choice about it, which goes to the server and comes back later, and which other devices change too.

/** `atOnce`: everything is answered before the next step. `isLost`: it was saved, but the answer didn't get here. */
type Step = {kind: 'choose'; keep: boolean; atOnce: boolean} | {kind: 'elsewhere'; keep: boolean} | {kind: 'send'; atOnce: boolean} | {kind: 'sync' | 'minute' | 'clock back'}
  | {kind: 'save'; pick: number; ok: boolean; isLost: boolean} | {kind: 'read'; pick: number; ok: boolean}
const step: fc.Arbitrary<Step> = fc.oneof(
  {weight: 3, arbitrary: fc.record({kind: fc.constant('choose' as const), keep: fc.boolean(), atOnce: fc.boolean()})},
  {weight: 2, arbitrary: fc.record({kind: fc.constant('elsewhere' as const), keep: fc.boolean()})},
  {weight: 4, arbitrary: fc.record({kind: fc.constant('send' as const), atOnce: fc.boolean()})},
  {weight: 4, arbitrary: fc.record({kind: fc.constant('sync' as const)})},
  {weight: 1, arbitrary: fc.record({kind: fc.constantFrom('minute' as const, 'clock back' as const)})},
  {weight: 3, arbitrary: fc.record({kind: fc.constant('save' as const), pick: fc.nat(3), ok: mostly, isLost: mostly.map(not => !not)})},
  {weight: 2, arbitrary: fc.record({kind: fc.constant('read' as const), pick: fc.nat(3), ok: mostly})},
)

interface Said {
  content: {keep: boolean; id: string}
  isOurs: boolean
}

fuzz('sends a place only if the newest choice says so', 300, fc.asyncProperty(fc.array(step, {maxLength: 40}), async steps => {
  vi.useFakeTimers()
  const settle = () => vi.advanceTimersByTimeAsync(0)
  const [saves, reads] = [createAnswers(), createAnswers()]
  /** What the server got, one after the other. The engine knows the first `synced` of them. */
  const server: Said[] = [{content: {keep: false, id: 'first'}, isOurs: false}]
  let synced = 1
  let isLost = false
  /** The newest choice here: how much was known then, and where it stands in `server` once it's there. */
  let choice: {keep: boolean; knew: number; at: number | null} | null = null
  const {isKept, keep} = createLocation({engine: {rpc: {room_state: {
    accountData: () => {
      const {content} = server[synced - 1]
      return reads.later(() => content)
    },
    setAccountData: ({content}: {content: Said['content']}) => {
      const saved = choice // only the newest is ever sent
      return saves.later(() => {
        if (saved) saved.at ??= server.length
        server.push({content, isOurs: true})
        return isLost
      }).then(lost => { if (lost) throw new Error('the answer got lost') })
    },
  }}}} as unknown as ChatCore)
  const isBack = () => choice === null || (choice.at !== null && choice.at < synced)
  /** Whether a yes is the newest that this device can know of. */
  const mayKeep = () => {
    const newest = server[synced - 1]
    if (isBack()) return newest.content.keep
    // Nobody knows whether what another device said was before the choice here or after it. Then both must be yes.
    const isInDoubt = !newest.isOurs && synced > choice!.knew
    return choice!.keep && (!isInDoubt || newest.content.keep)
  }
  const wrong: string[] = []
  /** Sends that wait for an answer, each with whether it could keep the place at any time since. */
  const waiting = new Set<{could: boolean}>()
  const look = () => waiting.forEach(one => { one.could ||= mayKeep() })
  const send = async () => {
    const one = {could: mayKeep()}
    waiting.add(one)
    const kept = await isKept('!a')
    waiting.delete(one)
    if (kept && (!one.could || (!isBack() && !choice!.keep))) wrong.push(`kept, although the choice here was ${choice?.keep} and the engine knows ${JSON.stringify(server.slice(0, synced))}`)
    return kept
  }
  try {
    for (const now of steps) {
      if (now.kind === 'choose') {
        choice = {keep: now.keep, knew: synced, at: null}
        keep('!a', now.keep).catch(() => {})
      } else if (now.kind === 'elsewhere') server.push({content: {keep: now.keep, id: `elsewhere ${server.length}`}, isOurs: false})
      else if (now.kind === 'send') void send()
      else if (now.kind === 'sync') synced = Math.min(synced + 1, server.length)
      else if (now.kind === 'save') {
        isLost = now.isLost
        saves.answer(now.pick, now.ok)
        isLost = false
      } else if (now.kind === 'read') reads.answer(now.pick, now.ok)
      else if (now.kind === 'minute') await vi.advanceTimersByTimeAsync(60_000)
      else vi.setSystemTime(Date.now() - 3_600_000)
      look()
      await settle()
      if (now.kind === 'choose' && now.atOnce) await saves.answerAll(settle)
      if (now.kind === 'send' && now.atOnce) await reads.answerAll(settle)
      look()
    }
    // With everything working again, both ends agree. Asking is what saves a choice that couldn't be saved.
    let kept: boolean | null = null
    for (let i = 0; i < 3; i++) {
      void send().then(answer => { kept = answer })
      await settle()
      await reads.answerAll(settle)
      await saves.answerAll(settle)
      synced = server.length
      look()
    }
    expect(wrong).toEqual([])
    const {content: {keep: said}, isOurs} = server.at(-1)!
    const chosen = choice as {keep: boolean} | null
    if (isOurs) expect([chosen?.keep, kept]).toEqual([said, said])
    // After a no here, a yes from elsewhere can be the older one.
    else if (!said || chosen?.keep !== false) expect(kept).toBe(said)
  } finally {
    vi.useRealTimers()
  }
}))
