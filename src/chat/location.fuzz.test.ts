import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {hasLocation, withoutLocation} from './location'
import {heic, jpeg} from './photos.testing'

// Whatever is in a file, taking out the place never fails, never changes the length, and never writes
// outside the parts that say where it was taken. After it, nothing says that any more.

const latin1 = (text: string) => Uint8Array.from(text, letter => letter.charCodeAt(0))
const textOf = (bytes: Uint8Array) => Array.from(bytes, byte => String.fromCharCode(byte)).join('')
const joined = (...parts: Uint8Array[]) => {
  const all = new Uint8Array(parts.reduce((sum, {length}) => sum + length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}
const uint32 = (value: number, little = false) => {
  const bytes = new Uint8Array(4)
  new DataView(bytes.buffer).setUint32(0, value, little)
  return bytes
}

const bytesOf = async (file: Blob) => new Uint8Array(await file.arrayBuffer())
const clean = async (bytes: Uint8Array<ArrayBuffer>, type: string) => {
  const file = new File([bytes], 'file', {type})
  const after = await withoutLocation(file)
  return {after, bytes: await bytesOf(after), had: await hasLocation(file)}
}

/** Bytes that no part of a file which says something about a place contains by chance. */
const noise = (maxLength = 60) => fc.uint8Array({maxLength}).map(bytes => bytes.map(byte => byte | 0x80))

// A file made of parts, each with what must be left of it.
interface Part {
  name: string
  bytes: Uint8Array
  /** Which bytes may change. */
  place: (at: number) => boolean
  /** Text that must be gone, one character for each byte. */
  secrets: string[]
}
const plain = (name: string, bytes: Uint8Array): Part => ({name, bytes, place: () => false, secrets: []})

interface Tiff {
  bytes: Uint8Array
  places: [from: number, to: number][]
  secrets: string[]
}

/** EXIF with a list of GPS values, laid out as cameras do: lists first, then what doesn't fit into them. */
const tiff: fc.Arbitrary<Tiff> = fc.record({
  little: fc.boolean(),
  others: fc.array(fc.nat(0x7fff), {maxLength: 4}),
  /** Kind, type, how many. 5 are fractions, 2 is text, 7 is anything. */
  values: fc.uniqueArray(fc.record({kind: fc.nat(31), type: fc.constantFrom(2, 5, 7), count: fc.integer({min: 1, max: 4})}), {selector: ({kind}) => kind, minLength: 1, maxLength: 6}),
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
  const places: Tiff['places'] = [[second, listEnd]]
  const secrets: string[] = []
  let free = listEnd + 4
  values.forEach(({kind, type, count}, i) => {
    const size = sizeOf[type] * count
    const at = size > 4 ? free : second + 2 + i * 12 + 8
    entry(second + 2 + i * 12, kind, type, count, free)
    const value = secret.slice(0, size)
    bytes.set(value, at)
    if (size <= 4) return
    secrets.push(textOf(value))
    places.push([at, at + size])
    free += size
  })
  return {bytes, places, secrets}
})

const exifPart = (name: string, before: (length: number) => Uint8Array): fc.Arbitrary<Part> => tiff.map(({bytes, places, secrets}) => {
  const head = before(bytes.length)
  return {name, bytes: joined(head, bytes), secrets, place: at => places.some(([from, to]) => at - head.length >= from && at - head.length < to)}
})

const digits = (length: number) => fc.array(fc.nat(9), {minLength: length, maxLength: length}).map(all => all.join(''))
const sign = fc.constantFrom('+', '-')
const coordinates = fc.tuple(sign, digits(2), digits(4), sign, digits(3), digits(4), fc.constantFrom('', '+035.2', '-1')).map(
  ([a, lat, latRest, b, long, longRest, height]) => `${a}${lat}.${latRest}${b}${long}.${longRest}${height}/`)
const textPart = (name: string, text: fc.Arbitrary<string>): fc.Arbitrary<Part> =>
  text.map(secret => ({name, bytes: latin1(secret), place: () => true, secrets: [secret]}))

const place = fc.oneof(
  exifPart('EXIF in JPEG', length => joined(Uint8Array.of(0xff, 0xe1, (length + 8) >> 8, (length + 8) & 255), latin1('Exif\0\0'))),
  exifPart('EXIF in PNG', length => joined(uint32(length), latin1('eXIf'))),
  exifPart('EXIF in WebP', length => joined(latin1('EXIF'), uint32(length, true))),
  textPart('coordinates', coordinates),
  textPart('XMP value', digits(3).map(value => `exif:GPSLatitude="${value},5N"`)),
  textPart('XMP element', digits(3).map(value => `<exif:GPSAltitude>${value}/1</exif:GPSAltitude>`)),
  fc.uint8Array({minLength: 20, maxLength: 60}).map((inside): Part => {
    const secret = inside.map(byte => byte | 0x80)
    return {name: 'loci', bytes: joined(uint32(secret.length + 8), latin1('loci'), secret), place: at => at >= 4, secrets: [textOf(secret)]}
  }),
)
const parts = fc.array(fc.oneof(place, noise().map(bytes => plain('noise', bytes))), {minLength: 1, maxLength: 6})
  // Noise in between, or one part could be read as belonging to the next.
  .map(all => all.flatMap(part => [part, plain('between', Uint8Array.of(0xaa, 0xbb, 0xcc, 0xdd))]))

const checkParts = async (all: Part[], type: string, wrap: (bytes: Uint8Array) => Uint8Array<ArrayBuffer>) => {
  const inside = joined(...all.map(({bytes}) => bytes))
  const before = wrap(inside)
  const {bytes: after, after: file, had} = await clean(before, type)
  const secrets = all.flatMap(part => part.secrets)
  expect(had).toBe(secrets.length > 0 || all.some(({name}) => name.startsWith('EXIF')))
  expect(after.length).toBe(before.length)
  const text = textOf(after)
  for (const secret of secrets) expect(text).not.toContain(secret)
  let at = before.length - inside.length
  expect(after.slice(0, at)).toEqual(before.slice(0, at))
  for (const {name, bytes, place: mayChange} of all) {
    bytes.forEach((byte, i) => {
      if (!mayChange(i) && after[at + i] !== byte) throw new Error(`Byte ${i} of ${name} was changed`)
    })
    at += bytes.length
  }
  expect(await withoutLocation(file)).toBe(file)
}

const box = (type: string) => (inside: Uint8Array) => joined(uint32(inside.length + 8), latin1(type), inside)

fuzz('takes every place out of a photo and changes nothing else', 150, fc.asyncProperty(parts, all => checkParts(all, 'image/jpeg', bytes => bytes as Uint8Array<ArrayBuffer>)))
fuzz('takes every place out of a video and changes nothing else', 100, fc.asyncProperty(parts, all => checkParts(all, 'video/mp4', box('moov'))))

// Files that are broken, or made to be. What must hold then is less, but it must always hold.

const pieces = fc.constantFrom('II*\0', 'MM\0*', 'Exif\0\0', 'eXIf', 'EXIF', '\0\0\0\0', '\xff\xe1', '\x88\x25', '\x25\x88', 'loci', 'moov', 'mdat', 'free', '\0\0\0\x1c', '\0\0\0\x01',
  'exif:GPSLatitude="', '<exif:GPSAltitude>', '</exif:GPSAltitude>', '"', '+48.8582+002.2945/', '+48.', '58+002.2').map(latin1)
const soup = fc.array(fc.oneof(pieces, fc.uint8Array({maxLength: 20})), {maxLength: 30}).map(all => joined(...all))
const damage = fc.array(fc.record({at: fc.double({min: 0, max: 1, noNaN: true, maxExcluded: true}), byte: fc.oneof(fc.constantFrom(0, 1, 8, 255), fc.nat(255))}), {maxLength: 12})
const damaged = fc.record({
  bytes: fc.oneof(fc.constantFrom(jpeg.slice(0, 400), heic.slice(0, 1200)), fc.tuple(tiff, noise()).map(([{bytes}, after]) => joined(bytes, after)), parts.map(all => joined(...all.map(({bytes}) => bytes)))),
  damage, cut: fc.option(fc.double({min: 0, max: 1, noNaN: true})), box: fc.option(fc.constantFrom('moov', 'uuid', 'mdat')),
}).map(({bytes, damage: changes, cut, box: type}) => {
  const broken = bytes.slice(0, cut === null ? undefined : Math.floor(cut * bytes.length))
  if (broken.length) changes.forEach(({at, byte}) => { broken[Math.floor(at * broken.length)] = byte })
  return type ? box(type)(broken) : broken
})
const anyType = fc.constantFrom('image/jpeg', 'image/heic', 'video/mp4', 'video/quicktime')

fuzz('copes with any bytes: same length, and nothing left that it would take out', 300, fc.asyncProperty(fc.oneof(soup, damaged), anyType, async (bytes, type) => {
  const {after, bytes: result} = await clean(bytes, type)
  expect(result.length).toBe(bytes.length)
  expect(await withoutLocation(after)).toBe(after)
}))

/** What the file says about itself, wrong or not, never leads out of the EXIF and into the picture. */
fuzz('never changes the picture after EXIF, whatever the EXIF says', 150, fc.asyncProperty(
  tiff, damage, fc.uint8Array({minLength: 100, maxLength: 3000}).map(bytes => bytes.map(byte => byte | 0x80)), async ({bytes}, changes, picture) => {
    const exif = bytes.slice()
    changes.forEach(({at, byte}) => { exif[Math.floor(at * exif.length)] = byte })
    const head = joined(Uint8Array.of(0xff, 0xe1, (exif.length + 8) >> 8, (exif.length + 8) & 255), latin1('Exif\0\0'))
    const {bytes: after} = await clean(joined(head, exif, picture), 'image/jpeg')
    expect(after.slice(-picture.length)).toEqual(picture)
  }))
