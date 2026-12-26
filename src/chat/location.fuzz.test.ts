import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz, share} from '@/fuzz.testing'
import {hasLocation, takeOutLocation, withoutLocation, withPlaceOf} from './location'
import {heic, hex, joined, jpeg, latin1, png, pngText, uint32} from './photos.testing'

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
  textPart(digits(3).map(value => `exif:GPSLatitude="${value},5N"`)),
  textPart(digits(3).map(value => `drone-dji:GpsLongtitude="${value}.5"`)),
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

fuzz('takes every place out of a photo and changes nothing else', 150, fc.asyncProperty(parts, all => checkPart(all, 'image/jpeg')))

/** What isn't sound or picture can say where it was, whatever kind of box it's in. */
const videoBox = fc.tuple(fc.constantFrom('moov', 'udta', 'uuid', 'meta', 'moof', 'mdat', 'free'), parts).map(([type, all]): Part => {
  const before = box(type)(all.before)
  return {before, after: ['mdat', 'free'].includes(type) ? before : box(type)(all.after)}
})
fuzz('takes every place out of a video and changes nothing else', 150, fc.asyncProperty(fc.array(videoBox, {minLength: 1, maxLength: 4}).map(joinParts), all => checkPart(all, 'video/mp4')))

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
  tiff, damage, fc.option(fc.nat(3000)), fc.uint8Array({minLength: 100, maxLength: 3000}).map(bytes => bytes.map(byte => byte | 0x80)), async ({bytes, pointingTo}, changes, beyond, picture) => {
    const exif = beyond === null ? bytes.slice() : pointingTo(bytes.length + beyond)
    changes.forEach(({at, byte}) => { exif[Math.floor(at * exif.length)] = byte })
    const {bytes: after} = await clean(joined(jpegHead(exif.length), exif, picture), 'image/jpeg')
    expect(after.slice(-picture.length)).toEqual(picture)
    expect(mayTellPlace(after.subarray(10, 10 + exif.length))).toBe(false)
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
