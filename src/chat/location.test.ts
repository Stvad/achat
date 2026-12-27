import {afterEach, expect, it, vi} from 'vitest'
import {createLocation, hasLocation, LAST, PIECE, takeOutLocation, withoutLocation, withPlaceOf} from './location'
import type {ChatCore} from './core'
import {exif, fragmentedMov, fragmentedMp4, heic, hex, joined, jpeg, latin1, png, pngChunk, pngText, uint32, unclearHeic} from './photos.testing'

const text = (file: Blob) => file.arrayBuffer().then(bytes => new TextDecoder('latin1').decode(bytes))
const photo = (bytes: Uint8Array<ArrayBuffer>, type: string) => new File([bytes], 'photo', {type, lastModified: 5})
const box = (type: string, content: string) => {
  const bytes = latin1(type + content)
  return joined(uint32(bytes.length + 4), bytes)
}
const mayStillTell = async (file: File) => (await takeOutLocation(file)).unclear
const expectClean = async (file: File) => expect([await hasLocation(file), await mayStillTell(file)]).toEqual([false, false])
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it.each([{type: 'image/jpeg', bytes: jpeg}, {type: 'image/heic', bytes: heic}])('takes the place out of a photo and leaves the rest ($type)', async ({type, bytes}) => {
  const before = photo(bytes, type)
  expect(await hasLocation(before)).toBe(true)
  const after = await withoutLocation(before)
  await expectClean(after)
  expect([after.size, after.type, after.name, after.lastModified]).toEqual([before.size, type, 'photo', 5])
  expect(await text(after)).toContain('2026:12:25 10:11:12')
  // Only where the place was, which is a small part.
  const [a, b] = [await text(before), await text(after)]
  const changed = [...a].filter((letter, i) => letter !== b[i]).length
  expect(changed).toBeGreaterThan(20)
  expect(changed).toBeLessThan(200)
})

it('knows a photo by its name when the browser doesn’t say what it is, and reads WebP', async () => {
  expect(await hasLocation(await withoutLocation(new File([heic], 'IMG_1.HEIC')))).toBe(false)
  expect(await hasLocation(new File([heic], 'IMG_1.HEIC'))).toBe(true)
  const webp = new File(['RIFF\0\0\0\0WEBPEXIF\x01\x02\0\0', exif], 'a.webp', {type: 'image/webp'})
  expect(await hasLocation(webp)).toBe(true)
  const after = await withoutLocation(webp)
  await expectClean(after)
  expect((await text(after)).slice(0, 20)).toBe((await text(webp)).slice(0, 20))
})

it('gives back the very same file when it says nothing about a place', async () => {
  for (const file of [await withoutLocation(photo(jpeg, 'image/jpeg')), new File(['x'], 'x.png', {type: 'image/png'}), new File(['+48.8582+002.2945/'], 'notes.txt', {type: 'text/plain'})]) {
    expect(await withoutLocation(file)).toBe(file)
  }
})

it('finds the place that photo editors write as text', async () => {
  const xmp = '<x exif:GPSLatitude="48,51.5N" exif:GPSLongitude = \'2,17.6E\' tiff:Make="A"><exif:GPSAltitude>35/1</exif:GPSAltitude></x>'
  const after = await text(await withoutLocation(new File([xmp], 'a.jpg', {type: 'image/jpeg'})))
  expect(after).not.toMatch(/GPS|48,51|2,17|35\/1/)
  expect(after).toContain('tiff:Make="A"')
  expect(after.length).toBe(xmp.length)
})

it('hides information about a photo that it can’t read, rather than sending it unread', async () => {
  const broken = jpeg.slice()
  const at = new TextDecoder('latin1').decode(broken).indexOf('Exif\0\0') + 6
  new DataView(broken.buffer).setUint32(at + 4, 0xffffff) // the first directory is far outside the file
  const after = await withoutLocation(photo(broken, 'image/jpeg'))
  expect(await text(after)).not.toContain('Exif\0\0MM')
})

it.each(['+48.8582+002.2945/', '-33.8568+151.2153+005.000/'])('takes the place out of a video, wherever the part with it is (%s)', async place => {
  const parts = [box('ftyp', 'isom'), box('mdat', 'pictures and sound'), box('moov', `before xyz ${place} after`)]
  const after = await withoutLocation(new File(parts, 'clip.mp4', {type: 'video/mp4'}))
  const [expected, found] = [await text(new Blob(parts)), await text(after)]
  expect(found).toBe(expected.replace(place, ' '.repeat(place.length)))
  expect(await withoutLocation(after)).toBe(after)
})

it('takes out a place that a video has as numbers', async () => {
  const place = box('loci', '\0\0\0\0\x15\x47name\0\0' + '\0\x02\x4b\x64' + '\0\x30\x5b\x22' + '\0\x23\0\0' + 'earth\0\0')
  const movie = box('moov', `before ${String.fromCharCode(...place)} after, by the way loci`)
  const after = await withoutLocation(new File([movie], 'clip.mp4', {type: 'video/mp4'}))
  const found = await text(after)
  expect(found).toMatch(/before \0\0\0.free\0+ after, by the way loci$/s)
  expect(found.length).toBe(movie.length)
  await expectClean(after)
})

it('copes with a video that is cut off or isn’t one', async () => {
  for (const content of ['', 'short', '\0\0\0\0mdat to the end', '\0\0\0\x02moov too small', '\xff\xff\xff\xffmoov too large']) {
    const file = new File([latin1(content)], 'a.mov', {type: 'video/quicktime'})
    expect(await withoutLocation(file)).toBe(file)
  }
})

it('takes the place out of what follows a broken part of a video', async () => {
  const [before, place] = ['\0\0\0\x02moov ', '+48.8582+002.2945/']
  const after = await withoutLocation(new File([box('ftyp', 'isom'), `${before}${place} after`], 'clip.mp4', {type: 'video/mp4'}))
  expect(await text(after)).toBe(await text(new Blob([box('ftyp', 'isom'), `${before}${' '.repeat(place.length)} after`])))
})

/** A box whose size says something else than how long it is, as four bytes or as the longer number. */
const claiming = (type: string, size: number | bigint, content: string) => {
  const long = typeof size === 'bigint'
  const bytes = Uint8Array.from('\0\0\0\x01' + type + (long ? '\0'.repeat(8) : '') + content, letter => letter.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  if (long) view.setBigUint64(8, size)
  else view.setUint32(0, size)
  return bytes
}

it.each([
  ['sound and pictures smaller than their own head', claiming('mdat', 2, '')],
  ['nothing, smaller than its own head', claiming('free', 7, '')],
  ['sound and pictures that go on after the end of the file', claiming('mdat', 0x7fffffff, '')],
  ['sound and pictures with a long size smaller than their own head', claiming('mdat', 9n, '')],
  ['a long size smaller than its own head, after which something looks like a box of nothing', claiming('mdat', 12n, 'free....\0\0\0\0free')],
  ['a long size that no file has', claiming('mdat', 2n ** 63n, '')],
  ['a long size smaller than its own head', claiming('moov', 12n, '')],
  ['a long size of nothing', claiming('moov', 0n, '')],
  // The next box would begin in the middle of the place.
  ['a size that ends within the place', claiming('moov', 8 + 12, '')],
  ['a long size that ends within the place', claiming('moov', 16n + 12n, '')],
])('takes the place out of what follows a box that is broken: %s', async (_, broken) => {
  const place = '+48.8582+002.2945/'
  const parts = (inside: string) => [box('ftyp', 'isom'), box('mdat', 'pictures'), broken, `....${inside} after`, box('udta', inside)]
  const after = await withoutLocation(new File(parts(place), 'clip.mp4', {type: 'video/mp4'}))
  expect(await text(after)).toBe(await text(new Blob(parts(' '.repeat(place.length)))))
})

const changedBytes = async (a: Blob, b: Blob) => {
  const [before, after] = [await text(a), await text(b)]
  expect(after.length).toBe(before.length)
  return [...before].filter((letter, i) => letter !== after[i]).length
}

// Read as a list, the picture here has 257 values that would all fit.
it.each([[0, 0], [5000, 8], [60_000, 8]])('never writes over the picture when the photo points to a wrong place (%i)', async (pointer, most) => {
  const large = new Uint8Array(200_000).fill(1)
  large.set(jpeg)
  const gpsEntry = jpeg.findIndex((byte, i) => byte === 0x88 && jpeg[i + 1] === 0x25)
  expect(gpsEntry).toBeGreaterThan(0)
  new DataView(large.buffer).setUint32(gpsEntry + 8, pointer)
  const before = photo(large, 'image/jpeg')
  expect(await changedBytes(before, await withoutLocation(before))).toBeLessThanOrEqual(most)
})

it('never writes over the picture when a value claims to be huge', async () => {
  const large = new Uint8Array(200_000).fill(1)
  large.set(jpeg)
  const view = new DataView(large.buffer)
  const start = new TextDecoder('latin1').decode(jpeg).indexOf('Exif') + 6
  const list = start + view.getUint32(jpeg.findIndex((byte, i) => byte === 0x88 && jpeg[i + 1] === 0x25) + 8)
  const latitude = Array.from({length: view.getUint16(list)}, (_, i) => list + 2 + i * 12).find(entry => view.getUint16(entry) === 2)!
  view.setUint32(latitude + 4, 20_000)
  const before = photo(large, 'image/jpeg')
  expect(await changedBytes(before, await withoutLocation(before))).toBeLessThanOrEqual(8)
})

/** Where the photo says that the latitude is, counted from the start of its EXIF. */
const latitudePointer = () => {
  const view = new DataView(jpeg.buffer)
  const start = new TextDecoder('latin1').decode(jpeg).indexOf('Exif') + 6
  const list = start + view.getUint32(jpeg.findIndex((byte, i) => byte === 0x88 && jpeg[i + 1] === 0x25) + 8)
  const entry = Array.from({length: view.getUint16(list)}, (_, i) => list + 2 + i * 12).find(at => view.getUint16(at) === 2)!
  return {start, at: entry + 8 - start}
}

it.each(['jpeg', 'png', 'webp', 'webp with the mark of a JPEG', 'avif'])('never follows a value out of the part of the file that EXIF has (%s)', async kind => {
  const {start, at} = latitudePointer()
  const length = new DataView(jpeg.buffer).getUint16(start - 8) - 8
  // Its size has bytes that aren't the same as text.
  const exif = new Uint8Array(0x8592)
  exif.set(jpeg.slice(start, start + length))
  const heads: Record<string, BlobPart[]> = {
    jpeg: [jpeg.slice(0, start - 8), uint32(exif.length + 8).slice(2), 'Exif\0\0'],
    png: [uint32(exif.length), 'eXIf'],
    webp: ['RIFF....WEBPEXIF', uint32(exif.length, true)],
    'webp with the mark of a JPEG': ['RIFF....WEBPEXIF', uint32(exif.length + 6, true), 'Exif\0\0'],
    avif: [uint32(0)],
  }
  // The picture begins right after it, except where nothing says how long it is.
  const outside = kind === 'avif' ? 70_000 : exif.length + 10
  new DataView(exif.buffer).setUint32(at, outside)
  const picture = new Uint8Array(100_000).fill(1)
  const before = new File([...heads[kind], exif, picture], 'photo', {type: `image/${kind.split(' ')[0]}`})
  const after = await withoutLocation(before)
  expect(await hasLocation(before)).toBe(true)
  expect(await hasLocation(after)).toBe(false)
  expect(new Uint8Array(await after.slice(-picture.length).arrayBuffer())).toEqual(picture)

  // The last bytes of it still count: nothing is given up there.
  new DataView(exif.buffer).setUint32(at, exif.length - 24)
  const whole = await withoutLocation(new File([...heads[kind], exif, picture], 'photo', {type: before.type}))
  expect(await text(whole)).toMatch(/MM\0\*/)
})

it('takes the start of EXIF away even when its part of the file claims to be empty', async () => {
  const {start} = latitudePointer()
  const broken = jpeg.slice()
  new DataView(broken.buffer).setUint16(start - 8, 2)
  expect(await text(await withoutLocation(photo(broken, 'image/jpeg')))).not.toContain('Exif\0\0MM')
})

it('leaves nothing that it would still find, even when taking out one place uncovers another', async () => {
  const after = await withoutLocation(new File(['Exif\0\0II*\0', exif], 'photo', {type: 'image/jpeg'}))
  expect(await hasLocation(after)).toBe(false)
})

it('finds the place in raw photos, and in HEIC from programs that leave out the usual mark', async () => {
  const raw = new File([exif], 'raw.dng', {type: 'image/x-adobe-dng'})
  const bare = new File(['....', new Uint8Array(4), exif], 'a.heic', {type: 'image/heic'})
  // Browsers don't know most kinds of raw photo, and there are too many to go by the name.
  const unknown = ['a.nef', 'a.cr2', 'a.arw', 'a.tif', 'a'].map(name => new File([exif], name))
  for (const file of [raw, bare, ...unknown]) {
    expect(await hasLocation(file)).toBe(true)
    expect(await hasLocation(await withoutLocation(file))).toBe(false)
  }
})

it('knows a photo when neither the browser nor the name says so', async () => {
  const xmp = '<x exif:GPSLatitude="48,51.5N"/>'
  for (const bytes of [jpeg, heic, await png(await pngText('compressed', 'XML:com.adobe.xmp', xmp)).arrayBuffer(), joined(latin1('RIFF\0\0\0\0WEBPEXIF\x01\x02\0\0'), exif)]) {
    const file = new File([bytes], 'photo')
    expect(await hasLocation(file)).toBe(true)
    await expectClean(await withoutLocation(file))
  }
})

it('finds the place in a PNG, and in EXIF that an editor put into a video', async () => {
  const png = new File(['....eXIf', exif], 'a.png', {type: 'image/png'})
  const video = new File([box('moov', 'nothing'), box('uuid', 'Exif\0\0' + String.fromCharCode(...exif))], 'a.mp4', {type: 'video/mp4'})
  for (const file of [png, video]) {
    expect(await hasLocation(file)).toBe(true)
    expect(await hasLocation(await withoutLocation(file))).toBe(false)
  }
})

it('goes by the name when the type says nothing', async () => {
  expect(await hasLocation(new File([jpeg], 'IMG.JPG', {type: 'application/octet-stream'}))).toBe(true)
  expect(await hasLocation(new File(['exif:GPSLatitude="48,51.5N"'], 'notes.txt', {type: 'application/octet-stream'}))).toBe(false)
})

// Cameras name HEIC photos .HIF, and there are more endings for JPEG than anyone remembers.
it.each([['DSC1.HIF', heic], ['a.mpo', jpeg], ['a.jfif', jpeg], ['a', jpeg], ['a', heic]])('knows a photo by how it begins, whatever it’s called (%s)', async (name, bytes) => {
  for (const type of ['', 'application/octet-stream']) {
    const file = new File([bytes], name, {type})
    expect(await hasLocation(file)).toBe(true)
    expect(await hasLocation(await withoutLocation(file))).toBe(false)
  }
})

it.each([
  'drone-dji:GpsLatitude="48.8582" drone-dji:GpsLongtitude="2.2945"', 'drone-dji:Latitude="48.8582"', "GPano:Longitude='48.8582'",
  '<drone-dji:GpsLongitude>48.8582</drone-dji:GpsLongitude>', '<geo:lat>48.8582</geo:lat>', 'geo:long="48.8582"', '<any:GPSPosition value="48.8582"/>',
])('takes out the place that drones and editors write in their own words (%s)', async words => {
  const says = `<x tiff:Make="A" ${words} exifEX:ISOSpeedLatitudeyyy="7"/>`
  for (const file of [new File([jpeg.slice(0, 2), says], 'a.jpg', {type: 'image/jpeg'}), png(await pngText('plain', 'XML:com.adobe.xmp', says)), png(await pngText('compressed', 'XML:com.adobe.xmp', says))]) {
    expect(await hasLocation(file)).toBe(true)
    const after = await withoutLocation(file)
    expect(await mayStillTell(after)).toBe(false)
    const left = file.type === 'image/png' ? (await png.texts(after))[0].content : await text(after)
    expect(left).not.toContain('48.8582')
    expect(left).toMatch(/<x tiff:Make="A" +exifEX:ISOSpeedLatitudeyyy="7"\/>/)
  }
})

it('finds the place wherever a TIFF has it, and stops where a list leads nowhere', async () => {
  // The first list has nothing but the way to the second.
  const second = new Uint8Array(littleTiff.length + 20)
  second.set(littleTiff)
  const view = new DataView(second.buffer)
  view.setUint32(4, 82, true)
  view.setUint16(82, 1, true)
  view.setUint16(84, 0x100, true)
  view.setUint32(96, 8, true)
  const file = new File([second], 'a.tif', {type: 'image/tiff'})
  expect(await hasLocation(file)).toBe(true)
  expect(await text(await withoutLocation(file))).not.toContain('48,51.5N')
  // Far outside, and where a list would have to go on after the end.
  view.setUint16(74, 5, true)
  for (const nowhere of [0xfffffff, 74]) {
    view.setUint32(96, nowhere, true)
    await expectClean(new File([second], 'a.tif'))
  }
})

it('looks for each way of writing a place in photos and videos alike', async () => {
  const numbers = box('loci', '\0'.repeat(24))
  expect(await hasLocation(new File([await withoutLocation(photo(jpeg, 'image/jpeg')), numbers], 'moving.jpg', {type: 'image/jpeg'}))).toBe(true)
  const xmp = '<x exif:GPSLatitude="48,51.5N"/>'
  for (const parts of [[box('moov', xmp)], [box('moov', 'nothing'), box('mdat', 'x'), box('uuid', xmp)]]) {
    const after = await withoutLocation(new File(parts, 'a.mp4', {type: 'video/mp4'}))
    expect(await text(after)).not.toContain('GPS')
    expect(after.size).toBe(new Blob(parts).size)
  }
})

const littleTiff = (() => {
  // One list with one entry that leads to a list of GPS values: the version, and the latitude as text.
  const bytes = new Uint8Array(80)
  const view = new DataView(bytes.buffer)
  const entry = (at: number, ...[tag, type, count, value]: number[]) => {
    view.setUint16(at, tag, true)
    view.setUint16(at + 2, type, true)
    view.setUint32(at + 4, count, true)
    view.setUint32(at + 8, value, true)
  }
  bytes.set([0x49, 0x49, 0x2a, 0])
  view.setUint32(4, 8, true)
  view.setUint16(8, 1, true)
  entry(10, 0x8825, 4, 1, 26)
  view.setUint16(26, 2, true)
  entry(28, 0, 1, 4, 2)
  entry(40, 2, 2, 8, 60)
  bytes.set(new TextEncoder().encode('48,51.5N'), 60)
  return bytes
})()

it.each(['IIRO', 'IIRS', 'IIU\0'])('takes the place out of raw photos from Olympus and Panasonic (%s)', async mark => {
  const bytes = littleTiff.slice()
  bytes.set(latin1(mark))
  // Panasonic has a whole JPEG in there, with the place once more.
  const raw = new File([bytes, jpeg], 'a.raw')
  expect(await hasLocation(raw)).toBe(true)
  const after = await withoutLocation(raw)
  await expectClean(after)
  expect(await text(after)).not.toContain('48,51.5N')
  expect((await text(after)).slice(0, 26)).toBe((await text(raw)).slice(0, 26))
  expect(after.size).toBe(raw.size)
})

it('takes the place out of the photo inside a raw one from Fujifilm', async () => {
  const raw = new File(['FUJIFILMCCD-RAW 0201', jpeg, new Uint8Array(500).fill(7)], 'DSCF1.RAF')
  expect(await hasLocation(raw)).toBe(true)
  const after = await withoutLocation(raw)
  await expectClean(after)
  expect((await text(after)).slice(-500)).toBe('\x07'.repeat(500))
})

/** What Canon calls CMT4: nothing but the list of GPS values. */
const cr3 = (values: Uint8Array<ArrayBuffer>, name = 'IMG_1.CR3') => new File([
  box('ftyp', 'crx \0\0\0\x01crx isom'), box('moov', String.fromCharCode(...box('uuid', '0123456789abcdef' + String.fromCharCode(...box('CMT4', String.fromCharCode(...values)))))), box('mdat', 'the picture')], name)
const gpsOnly = (count: number) => {
  const bytes = littleTiff.slice()
  new DataView(bytes.buffer).setUint32(4, 26, true)
  new DataView(bytes.buffer).setUint16(26, count, true)
  return bytes
}

it('takes the place out of a raw photo from Canon, and says nothing of one that has none', async () => {
  const raw = cr3(gpsOnly(2))
  expect(await hasLocation(raw)).toBe(true)
  const after = await withoutLocation(raw)
  expect(await text(after)).not.toContain('48,51.5N')
  const emptied = new Uint8Array(littleTiff.length)
  emptied.set([0x49, 0x49, 0x2a, 0, 8])
  expect((await text(after)).endsWith(`CMT4${String.fromCharCode(...emptied, 0, 0, 0, 19)}mdatthe picture`)).toBe(true)
  expect(after.size).toBe(raw.size)
  await expectClean(after)
  // Every one has the list, but only with its version if the camera didn't know where it was.
  const without = cr3(gpsOnly(1))
  expect(await withoutLocation(without)).toBe(without)
})

it('empties Canon’s list even when it makes no sense', async () => {
  const broken = await withoutLocation(cr3(gpsOnly(60_000)))
  expect(await text(broken)).not.toContain('48,51.5N')
  expect(await hasLocation(broken)).toBe(false)
})

it('doesn’t break a raw photo whose place it can’t read, but says so', async () => {
  const raw = exif.slice()
  new DataView(raw.buffer).setUint32(4, 0xffffff)
  const file = new File([raw], 'a.dng')
  expect(await withoutLocation(file)).toBe(file)
  expect(await mayStillTell(file)).toBe(true)
})

it('says so about every kind of picture that it doesn’t know', async () => {
  const unknown = ['8BPS\0\x01', 'FOVb\0\0', '\0MRM\0\0', 'II\x1a\0\0\0HEAPCCDR', 'II+\0\x08\0\0\0', 'MM\0+\0\x08\0\0', 'II\xbc\x01\x08\0', '\0\0\0\x0cJXL \r\n', '\0\0\0\x0cjP  \r\n']
  for (const start of unknown) {
    const bytes = latin1(start)
    for (const file of [new File([bytes], 'a', {type: ''}), new File([bytes], 'a.x3f', {type: 'application/octet-stream'}), new File([bytes], 'a', {type: 'image/x-something'})]) expect(await mayStillTell(file), start).toBe(true)
  }
  expect(await mayStillTell(new File(['something new'], 'a', {type: 'image/x-new'}))).toBe(true)
  // The name says that it's a photo, and nothing in it says which kind.
  expect(await mayStillTell(new File(['something new'], 'a.CR3'))).toBe(true)
})

it('says so when a place is written as text in a way it doesn’t know', async () => {
  for (const xmp of ['<x other:GPSLatitude=48,51.5N/>', '{"latitude": 48.8582}', '<exif:GPSLongitude><rdf:value>2,17.6E</rdf:value></exif:GPSLongitude>']) {
    expect(await mayStillTell(new File([jpeg.slice(0, 2), xmp], 'a.jpg', {type: 'image/jpeg'}))).toBe(true)
    expect(await mayStillTell(png(await pngText('compressed', 'XML:com.adobe.xmp', xmp)))).toBe(true)
  }
})

it('doesn’t bother anyone about pictures it knows, nor about other files', async () => {
  const heads = {'image/jpeg': '\xff\xd8\xff\xe0', 'image/gif': 'GIF89a', 'image/webp': 'RIFF\x01\x02\x03\x04WEBPVP8 ', 'image/bmp': 'BM', 'image/x-icon': '\0\0\x01\0', 'image/avif': '\0\0\0\x20ftypavif'}
  for (const [type, start] of Object.entries(heads)) expect(await mayStillTell(new File([latin1(start)], 'a', {type})), type).toBe(false)
  for (const file of [photo(jpeg, 'image/jpeg'), photo(heic, 'image/heic'), png(), new File(['<svg/>'], 'a.svg', {type: 'image/svg+xml'}), new File(['MMMM, IIRO'], 'notes.txt', {type: 'text/plain'}), new File(['PK'], 'a.zip'), new File([], 'empty')]) {
    expect(await mayStillTell(file), file.name).toBe(false)
  }
})

const profile = (kind: string, bytes: Uint8Array) => `\n${kind}\n    ${bytes.length}\n${hex(bytes)}\n`
const exifProfile = profile('exif', Uint8Array.from([...new TextEncoder().encode('Exif\0\0'), ...exif]))
const xmp = '<x exif:GPSLatitude="48,51.5N" tiff:Make="A"/>'

it.each([
  ['plain', 'Raw profile type exif', exifProfile, '323032363a31323a3235'],
  ['compressed', 'Raw profile type exif', exifProfile, '323032363a31323a3235'],
  ['compressed', 'Raw profile type APP1', profile('generic', exif), '323032363a31323a3235'],
  ['compressed', 'Raw profile type xmp', profile('xmp', new TextEncoder().encode(xmp)), hex(new TextEncoder().encode('tiff:Make="A"')).slice(0, 10)],
  ['compressed', 'XML:com.adobe.xmp', xmp, 'tiff:Make="A"'],
  ['compressed, international', 'XML:com.adobe.xmp', xmp, 'tiff:Make="A"'],
] as const)('takes the place out of what converters write into a PNG (%s, %s)', async (how, keyword, content, stays) => {
  const file = png(await pngText(how, keyword, content), await pngText('plain', 'Comment', 'hello'))
  expect(await hasLocation(file)).toBe(true)
  const after = await withoutLocation(file)
  await expectClean(after)
  const texts = await png.texts(after)
  expect(texts.map(({keyword: one}) => one)).toEqual([keyword, 'Comment'])
  expect(texts[0].content.length).toBe(content.length)
  expect(texts[0].content.replaceAll('\n', '')).toContain(stays)
  expect(texts[0].content.replaceAll('\n', '')).not.toMatch(/34382c35312e354e|48,51|00000030000000010000003300000001/)
  expect(texts.every(({intact}) => intact)).toBe(true)
  // The picture itself, and what follows it.
  expect((await text(after)).slice(-24)).toBe((await text(file)).slice(-24))
})

it('leaves out the place that ImageMagick writes into a PNG in plain words', async () => {
  const [latitude, longitude, date] = await Promise.all([pngText('plain', 'exif:GPSLatitude', '48/1,51/1'), pngText('compressed', 'xmp:GPSLongitude', '2,17.6E'), pngText('plain', 'exif:DateTime', '2026')])
  const file = png(latitude, longitude, date)
  expect(await hasLocation(file)).toBe(true)
  const after = await withoutLocation(file)
  expect((await png.texts(after)).map(({keyword}) => keyword)).toEqual(['exif:DateTime'])
  await expectClean(after)
})

it('leaves a PNG as it is when nothing in it is about a place', async () => {
  const file = png(await pngText('compressed', 'Raw profile type exif', profile('exif', littleTiff.slice(0, 8))), await pngText('compressed', 'parameters', 'a bridge at night'), await pngText('plain', 'Raw profile type iptc', profile('iptc', Uint8Array.of(1, 2))))
  expect(await withoutLocation(file)).toBe(file)
  expect(await hasLocation(file)).toBe(false)
})

it('says so when it can’t read what’s in a PNG', async () => {
  const good = await pngText('compressed', 'Raw profile type exif', exifProfile)
  const broken = good.slice()
  broken.fill(0xff, broken.length - 20, broken.length - 4) // the end of what's compressed
  const huge = await pngText('compressed', 'Comment', ' '.repeat(5_000_000))
  const odd = await pngText('compressed', 'Raw profile type exif', '\nexif\n 3\nnot hex\n')
  for (const [name, part] of Object.entries({broken, huge, odd})) {
    const file = png(part)
    expect(await mayStillTell(file), name).toBe(true)
    expect(await withoutLocation(file), name).toBe(file)
  }
  // Cut off in the middle of a text.
  expect(await mayStillTell(new File([png(good).slice(0, 80)], 'a.png', {type: 'image/png'}))).toBe(true)
})

it('leaves no wrong checksum in a PNG, which programs can refuse to open', async () => {
  const file = png(pngChunk('eXIf', exif), await pngText('plain', 'XML:com.adobe.xmp', xmp))
  expect((await png.parts(file)).every(({intact}) => intact)).toBe(true)
  const after = await withoutLocation(file)
  await expectClean(after)
  expect((await png.parts(after)).map(({type, intact}) => [type, intact])).toEqual(['IHDR', 'eXIf', 'tEXt', 'IDAT', 'IEND'].map(type => [type, true]))
  expect(await text(after)).toContain('2026:12:25 10:11:12')
})

it('finds a place after the end of a PNG', async () => {
  const file = new File([png(), jpeg], 'a.png', {type: 'image/png'})
  expect(await hasLocation(file)).toBe(true)
  expect(await hasLocation(await withoutLocation(file))).toBe(false)
})

it('is quick about a file that was made to take long', async () => {
  const many = await Promise.all(Array.from({length: 40}, () => pngText('compressed', 'Comment', ' '.repeat(1_000_000))))
  const slow = [
    png(await pngText('compressed', 'Raw profile type x', ' '.repeat(3_000_000))),
    png(...many),
    new File(['\0\0\0\0', 'II*\0'.repeat(12_000)], 'a.jpg', {type: 'image/jpeg'}),
    new File(['<exif:GPSa'.repeat(50_000)], 'a.jpg', {type: 'image/jpeg'}),
    new File([':GPSa="'.repeat(50_000), 'a'.repeat(1_000_000)], 'a.jpg', {type: 'image/jpeg'}),
  ]
  for (const file of slow) {
    const start = performance.now()
    await takeOutLocation(file)
    expect(performance.now() - start).toBeLessThan(3000)
  }
  for (const file of slow.slice(0, 3)) expect(await mayStillTell(file)).toBe(true)
}, 30_000)

it('says so when a video has a track for the place, as action cameras write', async () => {
  const movie = (kind: string) => new File([box('ftyp', 'isom'), box('moov', String.fromCharCode(...box(kind, '\0\0\0\0\0\0\0\x01')))], 'a.mp4', {type: 'video/mp4'})
  for (const kind of ['gpmd', 'camm', 'rtmd', 'djmd', 'gps ']) expect(await mayStillTell(movie(kind)), kind).toBe(true)
  expect(await mayStillTell(movie('avc1'))).toBe(false)
  expect(await mayStillTell(new File([movie('gpmd')], 'a.jpg', {type: 'image/jpeg'})), 'whatever it’s called').toBe(true)
  expect(await mayStillTell(new File([box('moov', 'the word gpmd')], 'a.mp4', {type: 'video/mp4'}))).toBe(false)
})

/** How files of other kinds begin. */
const transport = (packet: number, before = 0) => latin1(('\0'.repeat(before) + 'G@\x11\x10\0' + '\xff'.repeat(packet - before - 5)).repeat(4))
const matroska = (kind: string) => joined(Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3, 0xa3, 0x42, 0x86, 0x81, 1), Uint8Array.of(0x42, 0x82, 0x80 + kind.length), latin1(kind))

it.each(['ftypisom', 'ftypqt  ', 'moov', 'wide', 'mdat'])('knows a phone’s video when neither the browser nor the name says so (%s)', async kind => {
  const video = (place: string) => new File([box(kind.slice(0, 4), kind.slice(4)), box('moov', `xyz ${place} after`)], 'video')
  const after = await withoutLocation(video('+48.8582+002.2945/'))
  expect(await text(after)).toBe(await text(video(' '.repeat(18))))
  await expectClean(after)
})

it('knows a photo that is called a video', async () => {
  for (const brand of ['heic', 'mif1', 'miaf', 'avif', 'avis', '1pic']) {
    for (const file of [new File([box('ftyp', brand), box('mdat', 'Exif\0\0' + String.fromCharCode(...exif))], 'a.mp4'), new File([box('ftyp', brand), box('mdat', 'Exif\0\0' + String.fromCharCode(...exif))], 'a', {type: 'video/mp4'})]) {
      expect(await hasLocation(file), brand).toBe(true)
      await expectClean(await withoutLocation(file))
    }
  }
})

it('finds a place in what a program left as unused', async () => {
  expect(await hasLocation(new File([box('ftyp', 'isom'), box('free', '+48.8582+002.2945/')], 'a.mp4'))).toBe(true)
})

it('says so about every kind of video that it can’t read', async () => {
  const kinds = {mts: transport(192, 4), m2t: transport(188), avi: latin1('RIFF\x01\x02\x03\x04AVI LIST')}
  for (const [name, bytes] of Object.entries(kinds)) {
    for (const file of [new File([bytes], 'a'), new File([bytes], `a.${name}`), new File([bytes], 'a', {type: 'video/x-something'}), new File([bytes], 'a.ts', {type: 'video/mp2t'})]) expect(await mayStillTell(file), name).toBe(true)
  }
  for (const [name, start] of Object.entries({wmv: '0&\xb2u\x8ef\xcf\x11', flv: 'FLV\x01\x05', mpg: '\0\0\x01\xba!'})) {
    expect(await mayStillTell(new File([latin1(start)], 'a')), name).toBe(true)
  }
  for (const name of ['a.wmv', 'a.asf', 'a.MPG', 'a.mpeg', 'a.flv', 'a.mxf', 'a.ogv']) expect(await mayStillTell(new File(['something'], name)), name).toBe(true)
  expect(await mayStillTell(new File(['something'], 'a', {type: 'video/x-new'}))).toBe(true)
})

it.each(['webm', 'matroska'])('asks about a WebM or MKV only if it says something about a place, as one does that was made from a phone’s video (%s)', async kind => {
  const webm = (said: string) => new File([matroska(kind), 'x'.repeat(5e6), said, 'x'.repeat(5e6)], 'a')
  for (const said of ['ENCODER', 'gPs(1', 'gPs', 'gPsx', 'GPs1', 'gPs3']) expect(await mayStillTell(webm(said)), said).toBe(false) // three letters are there by chance
  for (const said of ['LOCATION', '+48.8582+002.2945/', 'GPS_Pos', 'GPS (2.2945, 48.8582, 15)', 'latitude', 'longtitude', '<geo:lat>48.8582</geo:lat>', 'geo:long="2.2945"', '+4851.49+00217.67/', 'GPS(2.2945,48.8582,15)', 'GPS(E: 2.294500, N: 48.858200, 35.00m)']) expect(await mayStillTell(webm(said)), said).toBe(true)
  // Wherever that is, although it's read piece by piece.
  const [length, from] = [matroska(kind).length, 2 ** 22 - 9]
  for (let at = from; at < from + 12; at++) expect(await mayStillTell(new File([matroska(kind), 'x'.repeat(at - length), 'LOCATION', 'x'.repeat(99)], 'a'))).toBe(true)
})

it('takes no other file for a video', async () => {
  const code = new File(['Go('.repeat(300)], 'a.ts', {type: 'video/mp2t'}) // what some computers say about TypeScript
  const module = new File(['export default {}'], 'vite.config.mts')
  const strings = ['metadata', 'free shipping', 'wide screens'].map(word => new File([uint32(word.length), word, ' +48.8582+002.2945/'], 'save.dat', {type: 'application/octet-stream'}))
  const genes = new File([('G' + 'ACGT'.repeat(47).slice(1)).repeat(4)], 'genes')
  const words = ['The free one, and moov: +48.8582+002.2945/', 'G'.repeat(9), '\n   free +48.8582+002.2945/'].map(all => new File([all], 'a'))
  for (const file of [code, module, ...strings, genes, ...words, new File([], 'a.mkv'), new File([], 'a', {type: 'video/mp4'})]) {
    expect(await takeOutLocation(file), file.name).toEqual({file, unclear: false})
  }
})

const inside = (...parts: Uint8Array[]) => String.fromCharCode(...joined(...parts))
const handler = (kind: string, before = '\0\0\0\0') => box('hdlr', `\0\0\0\0${before}${kind}${'\0'.repeat(12)}`)
/** How phones write the place: its length, a language, and the coordinates. */
const xyz = (place: string) => box('\xa9xyz', `\0${String.fromCharCode(place.length)}\x15\xc7${place}`)
/** A track of an iPhone, which says what its samples are about. */
const timed = (key: string) => box('mebx', `\0\0\0\0\0\0\0\x01${inside(box('keys', inside(box('\0\0\0\x01', inside(box('keyd', `mdta${key}`))))))}`)
/** Values with names, as Apple writes them: a list of names, and then what each says. */
const keyed = (all: Record<string, string>, kind = '\x01') => box('meta', inside(
  handler('mdta'),
  box('keys', `\0\0\0\0${inside(uint32(Object.keys(all).length), ...Object.keys(all).map(key => box('mdta', key)))}`),
  box('ilst', inside(...Object.values(all).map((value, i) => box(inside(uint32(i + 1)), inside(box('data', `\0\0\0${kind}\0\0\0\0${value}`)))))),
))
const movieWith = (...parts: Uint8Array[]) => new File([box('ftyp', 'isom'), box('moov', inside(...parts))], 'a.mp4', {type: 'video/mp4'})

it('says so when a video has a track that says where it was all along, or one with text', async () => {
  expect(await mayStillTell(movieWith(handler('meta'), timed('com.apple.quicktime.location.ISO6709')))).toBe(true)
  for (const kind of ['text', 'sbtl', 'subt', 'clcp']) for (const before of ['mhlr', undefined]) expect(await mayStillTell(movieWith(handler('vide'), handler(kind, before))), kind).toBe(true)
  // Every video of an iPhone has these, and the usual place for a place, which can be taken out.
  const usual = movieWith(handler('vide', 'mhlr'), handler('soun', 'mhlr'), handler('url ', 'dhlr'), handler('meta'), timed('com.apple.quicktime.video-orientation'), keyed({'com.apple.quicktime.location.accuracy.horizontal': '4.7', 'com.apple.quicktime.location.ISO6709': '+48.8582+002.2945/', 'com.apple.quicktime.make': 'Apple'}))
  expect(await hasLocation(usual)).toBe(true)
  await expectClean(await withoutLocation(usual))
})

/** Without its bytes, which must not be read. */
const huge = (size: number, head: Uint8Array<ArrayBuffer>, name: string, type = '') => {
  const file = new File([head], name, {type})
  const read: number[] = []
  Object.defineProperty(file, 'size', {value: size})
  file.slice = (from = 0, to = size) => {
    const part = new Blob([joined(head, new Uint8Array(16)).slice(from, Math.min(to, head.length + 16))])
    const {arrayBuffer} = part
    part.arrayBuffer = () => (read.push(to - from), arrayBuffer.call(part))
    return part
  }
  file.arrayBuffer = () => file.slice().arrayBuffer()
  return {file, read}
}

it('looks through a video of any size in pieces, also one that was cut off or has much unused room', async () => {
  const GB = 2 ** 30
  const ftyp = box('ftyp', 'isom')
  for (const start of [joined(ftyp, uint32(GB + 1), latin1('mdat')), joined(ftyp, uint32(GB - ftyp.length), latin1('free')), joined(uint32(GB), latin1('mdat'))]) {
    for (const [name, type] of [['a.mp4', 'video/mp4'], ['a.jpg', 'image/jpeg'], ['a', '']]) {
      const {file, read} = huge(GB, start, name, type)
      expect(await takeOutLocation(file)).toEqual({file, unclear: false})
      expect(Math.max(...read)).toBeLessThanOrEqual(PIECE)
      expect(read.reduce((sum, size) => sum + size)).toBeGreaterThanOrEqual(GB)
    }
  }
})

it('knows a large video by its pictures, whatever it’s called', async () => {
  // From 512 MB on, the size could be four letters.
  const start = joined(uint32(0x20202020), latin1('mdat'))
  for (const [name, type] of [['a', ''], ['a.jpg', ''], ['a.jpg', 'image/jpeg'], ['a.bin', 'application/octet-stream']]) {
    const file = new File([start, new Uint8Array(2 ** 26).fill(0x81), '+48.8582+002.2945/'], name, {type})
    const {file: after, unclear} = await takeOutLocation(file)
    expect([after.size, unclear, await text(after.slice(-20))], name).toEqual([file.size, false, `\x81\x81${' '.repeat(18)}`])
  }
})

it('doesn’t read what can’t be looked through, although it’s called a photo', async () => {
  const starts = {avi: latin1('RIFF\x01\x02\x03\x04AVI LIST'), mts: transport(192, 4), m2t: transport(188), wmv: latin1('0&\xb2u\x8ef\xcf\x11'), mpg: latin1('\0\0\x01\xba!'), 'larger than any photo': jpeg}
  for (const [name, start] of Object.entries(starts)) {
    const {file, read} = huge(2 ** 30, start, 'a.jpg', 'image/jpeg')
    expect(await takeOutLocation(file), name).toEqual({file, unclear: true})
    expect(Math.max(...read), name).toBeLessThan(1000)
  }
  const gif = joined(latin1('GIF89a\0'), new Uint8Array(1000).fill(0x47))
  expect(await mayStillTell(new File([gif], 'a.gif', {type: 'image/gif'})), 'a picture that looks like one of them').toBe(false)
})

it('finds the place in a photo that says first that it’s of a kind videos are, too', async () => {
  for (const brands of ['mp42\0\0\0\0mif1heic', 'isom\0\0\0\0miafavif', 'qt  \0\0\0\0msf1hevc']) {
    const file = new File([box('ftyp', brands), box('mdat', `Exif\0\0${inside(exif)}`)], 'IMG_1.HEIC', {type: 'image/heic'})
    expect(await hasLocation(file), brands).toBe(true)
    await expectClean(await withoutLocation(file))
  }
})

it.each([['mov', fragmentedMov], ['mp4', fragmentedMp4]])('looks for places between a video’s pictures too (%s)', async (kind, bytes) => {
  const before = new File([bytes], `a.${kind}`, {type: kind === 'mov' ? 'video/quicktime' : 'video/mp4'})
  expect((await text(before)).split(kind === 'mov' ? '+48.8582' : 'loci').length - 1, 'more than one').toBeGreaterThan(1)
  const after = await withoutLocation(before)
  expect(after.size).toBe(before.size)
  expect(await text(after)).not.toMatch(/48\.8582|loci/)
  await expectClean(after)
})

const numbers = '\0\0\0\0\x15\x47\0\0\0\x02\x4b\x64\0\x30\x5b\x22\0\x23\0\0earth\0\0'
it.each([
  ['words', latin1('+48.8582+002.2945/'), latin1(' '.repeat(18))],
  ['numbers', box('loci', numbers), box('free', '\0'.repeat(numbers.length))],
])('finds a place wherever it is in a large video, and keeps the rest (%s)', async (_, place, blank) => {
  const size = PIECE * 2 + 1000
  const around = new Uint8Array(size).fill(0x81)
  const head = joined(box('ftyp', 'isom'), uint32(size + place.length + 8), latin1('mdat'))
  // What's read at once ends at a multiple of PIECE. What begins shortly before that is looked at with the next piece.
  const ends = [PIECE, PIECE - LAST, 2 * PIECE - LAST]
  const nearby = [-place.length - 1, -place.length, -9, -8, -7, -5, -4, -3, -1, 0, 1]
  await Promise.all([0, size, ...ends.flatMap(end => nearby.map(by => end + by - head.length))].map(async at => {
    const file = (inside: Uint8Array<ArrayBuffer>) => new File([head, around.subarray(0, at), inside, around.subarray(at)], 'a.mp4')
    const after = await withoutLocation(file(place))
    expect(Buffer.from(await after.arrayBuffer()).equals(Buffer.from(await file(blank).arrayBuffer())), `${at}`).toBe(true)
  }))
}, 30_000)

it('takes out coordinates in every notation that videos have', async () => {
  for (const place of ['+48.8582+2.2945/', '+48+002/', '-48-002/', '+4851+00217/', '+4851.49+00217.67/', '+485129.5+0021740.2/', '+48.8582+002.2945+035.000CRSWGS_84/', '+48.8582+2/', '+48+2.2945/']) {
    const video = (said: string) => movieWith(box('udta', inside(xyz(said))), keyed({'com.apple.quicktime.location.ISO6709': said}))
    const after = await withoutLocation(video(place))
    expect(await text(after), place).toBe(await text(video(' '.repeat(place.length))))
    await expectClean(after)
  }
  // Neither days nor numbers of other kinds.
  for (const other of ['2026-12-25/', '-1234-5678/', '10-20/', '+1.5/', 'a-12.5-3.5b', '-12-25/']) expect(await hasLocation(movieWith(latin1(other))), other).toBe(false)
})

it('asks when a value that is about the place says something it doesn’t know', async () => {
  const [iso, words] = ['com.apple.quicktime.location.ISO6709', '48.8582, 2.2945']
  for (const [name, part] of Object.entries({
    xyz: xyz(words), 'xyz, without the end': xyz('+48.8582+2.2945'), 'as iTunes has it': box('\xa9xyz', inside(box('data', `\0\0\0\x01\0\0\0\0${words}`))),
    key: keyed({[iso]: words}), 'one of several': keyed({make: 'A', location: words}), 'in another language': keyed({'location-eng': words}), 'as numbers': keyed({latitude: '\x42\x43\x6e\xcc'}, '\x17'),
    'two bytes for each letter': keyed({[iso]: [...'+48.8582+002.2945/'].map(letter => `\0${letter}`).join('')}, '\x02'),
    'a name without a value': box('keys', `\0\0\0\0\0\0\0\x01${inside(box('mdta', iso))}`),
  })) {
    expect(await mayStillTell(movieWith(part)), name).toBe(true)
    expect(await mayStillTell(new File([box('ftyp', 'isom'), box('mdat', inside(part))], 'a.mp4')), `${name}, between the pictures`).toBe(true)
  }
  const twice = keyed({location: '+48.8582+002.2945/;+48.8582+002.2945/'}) // as ffmpeg makes one of two
  for (const part of [xyz(''), xyz('+48.8582+002.2945/'), box('\xa9xyz', inside(box('data', '\0\0\0\x01\0\0\0\0+48.8582+002.2945/'))), twice, keyed({[iso]: '', make: words}), keyed({'com.apple.quicktime.location.accuracy.horizontal': '4.7'})]) expect(await mayStillTell(movieWith(part))).toBe(false)
})

it('asks about what cameras of other makers write', async () => {
  const mett = (mime: string) => box('mett', `\0\0\0\0\0\0\0\x01\0${mime}\0`)
  for (const [name, file] of Object.entries({
    Insta360: new File([fragmentedMp4, 'anything', '8db42d694ccc418790edff439fe026bf'], 'a.mp4'),
    'a photo from Insta360': new File([jpeg, 'anything', '8db42d694ccc418790edff439fe026bf'], 'a.jpg'),
    Parrot: movieWith(mett('application/octet-stream;type=com.parrot.videometadata3')),
    'a track of an unknown kind': movieWith(mett('')),
    'a track of a kind with a name': movieWith(mett('application/gpx+xml')),
    'a track with a name that begins like a harmless one': movieWith(mett('application/metadata')),
    'subtitles as pictures': movieWith(handler('subp')),
    'a dashcam': new File([box('ftyp', 'isom'), box('mdat', 'xx\0\0\x80\0freeGPS xx')], 'a.mp4'),
    'a dashcam’s end': new File([box('ftyp', 'isom'), box('mdat', 'xxGPSDATA--2026')], 'a.mp4'),
    'another dashcam': new File([box('ftyp', 'isom'), box('mdat', 'xxLIGOGPSINFO\0')], 'a.mp4'),
    'a moving photo with subtitles': new File([jpeg, inside(handler('text'))], 'a.jpg'),
    'the log of a dashcam': new File([box('ftyp', 'isom'), box('free', inside(box('gps ', 'x'.repeat(70_000))))], 'a.mp4'),
    'the log of another': movieWith(box('gps0', 'x')),
    'what a receiver says': new File([box('ftyp', 'isom'), box('free', '[1]$GPRMC,101112.00,A,4851.492,N,00217.670,E')], 'a.mp4'),
    Nikon: movieWith(box('NCTG', '\0\0\0\x01\0\x02\0\x02A\0\x01\x20\0\x02\0\x05\0\x03')),
    'another name for the place': movieWith(box('@xyz', '\0\x0e\x15\xc748.8582,2.2945')),
    RVMI: movieWith(box('RVMI', '\0\0\0\0\0\0\0\x01')),
  })) expect(await mayStillTell(file), name).toBe(true)
  expect(await mayStillTell(movieWith(box('NCTG', '\0\0\0\x01\0\x02\0\x02A\0'))), 'Nikon without a place').toBe(false)
  // Android phones write these, about which picture is the photo, or how the phone moved.
  for (const mime of ['application/microvideo-image-meta', 'application/motionphoto-image-meta', 'application/meta', 'application/arcore-gyro-0']) expect(await mayStillTell(movieWith(mett(mime))), mime).toBe(false)
})

it.each([
  ' exif:GPSLatitude="1"', ' EXIF:GPSLATITUDE="1"', ' exif:GPSStatus="1"', ' drone:GpsStatus="1"', ' drone:gps_status="1"', ' geo:lat="1"', ' GEO:LAT="1"', '<latitude>1', '<LATITUDE>1', '{"longitude": 1}',
  'II*\0', 'MM\0*', 'keydmdtacom.apple.quicktime.location.ISO6709', '+48.8582+2.2945/', '-485129.5-0021740.2/', '+48+002/',
])('finds each of these alone between a video’s pictures (%s)', async said => {
  const {file, unclear} = await takeOutLocation(new File([box('ftyp', 'isom'), box('mdat', `\0\0\0\0${said}\0\0\0\0\0\0\0\0`)], 'a.mp4'))
  expect(unclear || !(await text(file)).includes(said)).toBe(true)
})

it('reads the EXIF that Ricoh puts into a box of its own', async () => {
  const video = movieWith(box('RMKN', inside(exif)))
  expect(await hasLocation(video)).toBe(true)
  await expectClean(await withoutLocation(video))
})

it('looks through a video that begins with unused room and is called a photo, without reading all of it at once', async () => {
  const {file, read} = huge(2 ** 30, joined(box('free', ''), latin1('+48.8582+2.2945/')), 'a.jpg', 'image/jpeg')
  expect((await takeOutLocation(file)).file).not.toBe(file)
  expect(Math.max(...read)).toBeLessThanOrEqual(PIECE)
})

it('asks about a sound with chapters only if they say something about a place', async () => {
  const sound = (said: string, brand = 'M4A ') => new File([box('ftyp', brand), box('mdat', `\0\x03${said}`), box('moov', inside(handler('soun'), handler('text')))], 'a.m4a', {type: 'audio/mp4'})
  for (const brand of ['M4A ', 'M4B ']) expect(await mayStillTell(sound('One', brand))).toBe(false)
  expect(await mayStillTell(sound('GPS (2.2945, 48.8582, 15)'))).toBe(true)
  expect(await mayStillTell(sound(`Exif\0\0${inside(exif)}`)), 'its cover, which was looked at').toBe(false)
  expect(await mayStillTell(sound('One', 'isom')), 'what can be a video').toBe(true)
})

it('asks about a photo within an MKV only if it says where it was taken', async () => {
  const cover = async (bytes: Blob, before = 0) => mayStillTell(new File([matroska('matroska'), 'x'.repeat(before), bytes], 'a.mkv'))
  const photoWithout = await withoutLocation(photo(jpeg, 'image/jpeg'))
  for (const before of [0, PIECE - 200]) expect([await cover(new Blob([jpeg]), before), await cover(photoWithout, before)]).toEqual([true, false])
})

it('is quick about a video that is nothing but digits, as dark grey is, and about lists of names without values', async () => {
  const names = box('keys', `\0\0\0\0\0\0\0\x01${inside(box('mdta', 'location'))}`)
  const start = performance.now()
  for (const content of [new Uint8Array(PIECE).fill(0x30), joined(...Array.from({length: 5000}, () => names), box('ilst', ''))]) await takeOutLocation(new File([box('ftyp', 'isom'), content], 'a.mp4'))
  expect(performance.now() - start).toBeLessThan(1000)
})

it('asks about an MKV with subtitles that are compressed', async () => {
  const subtitles = (how: string) => new File([matroska('matroska'), latin1(`\x6d\x80\x8a\x62\x40\x87\x50\x31\x81\0\x50\x34${how}S_TEXT/UTF8`)], 'a.mkv')
  expect(await mayStillTell(subtitles('\x80'))).toBe(true)
  expect(await mayStillTell(subtitles('\x84\x42\x54\x81\0'))).toBe(true)
  expect(await mayStillTell(subtitles('\x87\x42\x54\x81\x03\x42\x55\x80')), 'only the same start of each is left out').toBe(false)
})

it('stops looking when nobody wants to know any more, and looks again if somebody does', async () => {
  for (const start of [box('ftyp', 'isom'), matroska('matroska')]) {
    const {file, read} = huge(2 ** 30, start, 'a')
    const stop = new AbortController()
    const {slice} = file
    file.slice = (...range) => {
      if (read.length === 5) stop.abort()
      return slice(...range)
    }
    await expect(takeOutLocation(file, stop.signal)).rejects.toThrow()
    expect(read.length).toBeLessThan(10)
    expect((await takeOutLocation(file)).unclear).toBe(false)
    expect(read.length).toBeGreaterThan(200)
  }
})

it('doesn’t read a photo that nobody wants to know about any more', async () => {
  const file = new File([jpeg], 'a.jpg')
  const read = vi.spyOn(file, 'arrayBuffer')
  const stop = new AbortController()
  const looking = takeOutLocation(file, stop.signal)
  stop.abort()
  await expect(looking).rejects.toThrow()
  expect(read).not.toHaveBeenCalled()
})

it('looks again at a file that couldn’t be read', async () => {
  const file = new File([jpeg], 'a.jpg')
  const read = vi.spyOn(file, 'arrayBuffer').mockRejectedValueOnce(new Error('busy'))
  await expect(takeOutLocation(file)).rejects.toThrow('busy')
  expect((await takeOutLocation(file)).file).not.toBe(file)
  expect(read).toHaveBeenCalledTimes(2)
})

it('goes by how a sound begins too', async () => {
  for (const type of ['audio/webm', 'audio/x-matroska']) expect(await mayStillTell(new File([matroska('webm'), 'LOCATION'], 'a', {type})), type).toBe(true)
})

it('gives a redrawn photo the place of the one it was made from, and nothing else', async () => {
  const redrawn = await withoutLocation(photo(jpeg, 'image/jpeg'))
  const after = await withPlaceOf(photo(heic, 'image/heic'), redrawn)
  expect([after.name, after.type, after.lastModified]).toEqual([redrawn.name, redrawn.type, redrawn.lastModified])
  const [whole, drawn] = [await text(after), await text(redrawn)]
  const [from, length] = [whole.indexOf('\xff\xe1'), whole.length - drawn.length]
  expect(from, 'after what a drawn JPEG begins with').toBe(20)
  const added = whole.slice(from, from + length)
  expect(whole.slice(0, from) + whole.slice(from + length)).toBe(drawn)
  // N 48/1 51/1 2960/100, as in the photo.
  expect(added).toMatch(/^\xff\xe1..Exif\0\0MM\0\*/s)
  expect(added).toContain('\0\0\0\x30\0\0\0\x01\0\0\0\x33\0\0\0\x01\0\0\x0b\x90\0\0\0\x64')
  expect(await hasLocation(after)).toBe(true)
  await expectClean(await withoutLocation(after))
})

it('leaves a redrawn photo as it is when there’s no place to give it', async () => {
  const redrawn = photo(jpeg, 'image/jpeg')
  const broken = heic.slice()
  new DataView(broken.buffer).setUint32(Buffer.from(heic).indexOf('MM\0*') + 4, 0xffffff)
  for (const from of [await withoutLocation(photo(heic, 'image/heic')), photo(broken, 'image/heic'), new File(['x'], 'a.heic')]) expect(await withPlaceOf(from, redrawn)).toBe(redrawn)
  const none = new File(['no JPEG'], 'a.jpg')
  expect(await withPlaceOf(photo(heic, 'image/heic'), none)).toBe(none)
})

it('leaves the kind of a video’s box alone when what follows could be part of the same name', async () => {
  const video = new File([box('moov', 'exif:GPSLatitude="48,51.5N"')], 'a.mp4', {type: 'video/mp4'})
  const {file, unclear} = await takeOutLocation(video)
  expect(await text(file)).toContain('moov')
  expect(unclear, 'the place is still there').toBe(true)
})

it('takes no lines of a drawing for a place', async () => {
  const svg = (inside: string) => new File([`<svg><path d="m1 2l-10.5-102.5 3 4"/>${inside}</svg>`], 'a.svg', {type: 'image/svg+xml'})
  expect(await hasLocation(svg(''))).toBe(false)
  expect(await text(await withoutLocation(svg('<geo:lat>48.8582</geo:lat>')))).toBe(await text(svg(' '.repeat(26))))
})

it('takes no large part of a photo for a place', async () => {
  // Four letters come up by chance in the picture of a large file. What follows a real one is short.
  const large = new Uint8Array(200_000).fill(0x81)
  new DataView(large.buffer).setUint32(100, 150_000)
  large.set(new TextEncoder().encode('loci'), 104)
  const file = new File([jpeg.slice(0, 2), large], 'a.jpg', {type: 'image/jpeg'})
  expect(await hasLocation(file)).toBe(false)
})

const setUp = (saved: unknown = null) => {
  const server = {content: saved, offline: false}
  const state = {
    accountData: vi.fn(async () => server.content),
    setAccountData: vi.fn(async ({content}: {content: unknown}) => {
      if (server.offline) throw new Error('offline')
      server.content = content
      return null
    }),
  }
  return {server, state, location: createLocation({engine: {rpc: {room_state: state}}} as unknown as ChatCore)}
}

it('leaves the place out unless this chat was set to keep it', async () => {
  expect(await setUp().location.isKept('!a')).toBe(false)
  expect(await setUp({keep: 'yes'}).location.isKept('!a')).toBe(false)
  expect(await setUp({keep: true}).location.isKept('!a')).toBe(true)
  expect(await setUp().location.look(photo(heic, 'image/heic'))).toBe('known')
  expect(await setUp().location.look(photo(jpeg, 'image/jpeg'))).toBe('known')
  expect(await setUp().location.look(new File(['8BPS'], 'a.psd'))).toBe('unclear')
  expect(await setUp().location.look(photo(unclearHeic, 'image/heic'))).toBe('unclear')
  const {location, state} = setUp()
  state.accountData.mockRejectedValue(new Error('offline'))
  expect(await location.isKept('!a')).toBe(false)
})

it('goes by a choice at once, says when it couldn’t be saved, and saves it later', async () => {
  const {location, server} = setUp({keep: true})
  server.offline = true
  await expect(location.keep('!a', false)).rejects.toThrow('offline')
  expect([await location.isKept('!a'), await location.isKept('!b')]).toEqual([false, true])
  server.offline = false
  await location.isKept('!a')
  await vi.waitFor(() => expect(server.content).toMatchObject({keep: false}))
})

it('follows a later choice made on another device', async () => {
  const {location, server} = setUp()
  await location.keep('!a', true)
  expect(await location.isKept('!a')).toBe(true)
  server.content = {keep: false}
  expect(await location.isKept('!a')).toBe(false)
})

it('stops keeping places once another device said so, even if nothing was sent in between', async () => {
  vi.useFakeTimers()
  const {location, state} = setUp()
  state.setAccountData.mockResolvedValue(null) // saved, but not back with a sync yet
  await location.keep('!a', true)
  expect(await location.isKept('!a')).toBe(true)
  // Later it came back, and then the other device changed it. Here it was never asked for meanwhile.
  vi.advanceTimersByTime(60_000)
  expect(await location.isKept('!a')).toBe(false)
})

it('ends with the last of several quick choices', async () => {
  const {location, server, state} = setUp()
  let answerFirst = () => {}
  state.setAccountData.mockImplementationOnce(async ({content}) => {
    await new Promise<void>(resolve => (answerFirst = resolve))
    server.content = content
    return null
  })
  const first = location.keep('!a', true)
  await vi.waitFor(() => expect(state.setAccountData).toHaveBeenCalled())
  const others = [false, true, false].map(keep => location.keep('!a', keep))
  answerFirst()
  await Promise.all([first, ...others])
  expect(server.content).toMatchObject({keep: false})
  expect(state.setAccountData, 'those in between would only come back later').toHaveBeenCalledTimes(2)
})

it('leaves the place out after a quick yes and no, whichever of them has come back from the server', async () => {
  const {location, state} = setUp()
  state.setAccountData.mockResolvedValue(null) // saved, but not back with a sync yet
  await location.keep('!a', true)
  await location.keep('!a', false)
  expect(await location.isKept('!a')).toBe(false)
  state.accountData.mockResolvedValue({keep: true})
  expect(await location.isKept('!a')).toBe(false)
})

it('leaves the place out for as long as the server hasn’t sent back that it should', async () => {
  const {location, state} = setUp({keep: true})
  state.setAccountData.mockResolvedValue(null)
  await location.keep('!a', false)
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600_000)
  expect(await location.isKept('!a')).toBe(false)
})

it('still leaves the place out after a moment in which the engine couldn’t say', async () => {
  const {location, state} = setUp({keep: true})
  state.setAccountData.mockResolvedValue(null)
  await location.keep('!a', false)
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
  state.accountData.mockRejectedValueOnce(new Error('closed'))
  expect([await location.isKept('!a'), await location.isKept('!a')]).toEqual([false, false])
})

it('doesn’t undo what another device said since by saving a choice twice', async () => {
  const {location, server, state} = setUp()
  let answer = () => {}
  state.setAccountData.mockImplementationOnce(() => new Promise(resolve => (answer = () => resolve(null))))
  const chosen = location.keep('!a', true)
  await vi.waitFor(() => expect(state.setAccountData).toHaveBeenCalled())
  await location.isKept('!a') // asks while it isn't saved yet, so it's saved again if need be
  server.content = {keep: false}
  answer()
  await chosen
  await new Promise(resolve => setTimeout(resolve))
  expect(server.content).toEqual({keep: false})
})

it('isn’t slowed down by lists that lead back to each other', async () => {
  const [entries, values] = [512, 32]
  const gps = 8 + 2 + entries * 12 + 4
  const value = gps + 2 + values * 12
  const bytes = new Uint8Array(value + 24)
  const view = new DataView(bytes.buffer)
  const entry = (at: number, tag: number, type: number, count: number, to: number) => {
    view.setUint16(at, tag)
    view.setUint16(at + 2, type)
    view.setUint32(at + 4, count)
    view.setUint32(at + 8, to)
  }
  bytes.set(new TextEncoder().encode('MM\0*'))
  view.setUint32(4, 8)
  view.setUint16(8, entries)
  for (let i = 0; i < entries; i++) entry(10 + i * 12, 0x8825, 4, 1, gps)
  view.setUint32(gps - 4, 8) // the next list is this one
  view.setUint16(gps, values)
  for (let i = 0; i < values; i++) entry(gps + 2 + i * 12, i, 5, 3, value)
  bytes.fill(0x81, value)
  const started = performance.now()
  const after = new Uint8Array(await (await withoutLocation(photo(bytes, 'image/tiff'))).arrayBuffer())
  expect(after.slice(gps).every(byte => byte === 0)).toBe(true)
  expect(performance.now() - started).toBeLessThan(1000)
})

/** The server, and the engine that hears of what it has only with `sync`. Without a number it's everything so far. */
const setUpBehind = (saved: unknown = null) => {
  const sent: unknown[] = [saved]
  let synced = 1
  const server = {
    sent,
    isAnswerLost: false,
    sync: (upTo = sent.length) => { synced = upTo },
  }
  const state = {
    accountData: async () => sent[synced - 1],
    setAccountData: async ({content}: {content: unknown}) => {
      sent.push(content)
      if (server.isAnswerLost) throw new Error('offline')
    },
  }
  return {server, location: createLocation({engine: {rpc: {room_state: state}}} as unknown as ChatCore)}
}

it('leaves the place out after a quick yes and no, however late the yes comes back', async () => {
  const {location, server} = setUpBehind()
  await location.keep('!a', true)
  await location.keep('!a', false)
  // As on a phone that was locked right after.
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600_000)
  expect(await location.isKept('!a')).toBe(false)
  server.sync(2)
  expect(await location.isKept('!a')).toBe(false)
  server.sync()
  expect(await location.isKept('!a')).toBe(false)
})

it.each([
  {before: 'nothing', saved: null},
  {before: 'an earlier no', saved: {keep: false, id: 'earlier'}},
])('leaves the place out at once when another device says no after a yes here (before it was $before)', async ({saved}) => {
  const {location, server} = setUpBehind(saved)
  await location.keep('!a', true)
  expect(await location.isKept('!a')).toBe(true)
  server.sent.push({keep: false, id: 'elsewhere'})
  server.sync()
  expect(await location.isKept('!a')).toBe(false)
})

it('follows a later no from another device even when a yes here seemed not to be saved, and leaves that no alone', async () => {
  const {location, server} = setUpBehind()
  server.isAnswerLost = true
  await expect(location.keep('!a', true)).rejects.toThrow('offline')
  expect(await location.isKept('!a')).toBe(true)
  server.isAnswerLost = false
  server.sent.push({keep: false, id: 'elsewhere'})
  server.sync()
  expect(await location.isKept('!a')).toBe(false)
  await new Promise(resolve => setTimeout(resolve))
  expect(server.sent.at(-1)).toEqual({keep: false, id: 'elsewhere'})
})

it('doesn’t count a yes for longer because the clock went back', async () => {
  const {location} = setUpBehind()
  await location.keep('!a', true)
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 3_600_000)
  expect(await location.isKept('!a')).toBe(false)
})

it('goes by a yes after a quick no although only the no has come back', async () => {
  const {location, server} = setUpBehind()
  await location.keep('!a', false)
  await location.keep('!a', true)
  server.sync(2)
  expect(await location.isKept('!a')).toBe(true)
})

it('goes by what was chosen while the engine was still looking', async () => {
  const {location, state} = setUp()
  await location.keep('!a', true)
  let answer = () => {}
  state.accountData.mockImplementationOnce(() => new Promise(resolve => (answer = () => resolve({keep: true}))))
  const kept = location.isKept('!a')
  await location.keep('!a', false)
  answer()
  expect(await kept).toBe(false)
})

it('leaves the place out while the engine can’t say what other devices chose', async () => {
  const {location, state} = setUp()
  state.accountData.mockRejectedValue(new Error('closed'))
  await location.keep('!a', true)
  expect(await location.isKept('!a')).toBe(false)
})
