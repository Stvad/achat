import {afterEach, expect, it, vi} from 'vitest'
import {createLocation, hasLocation, withoutLocation} from './location'
import type {ChatCore} from './core'
import {heic, jpeg} from './photos.testing'

const text = (file: Blob) => file.arrayBuffer().then(bytes => new TextDecoder('latin1').decode(bytes))
const photo = (bytes: Uint8Array<ArrayBuffer>, type: string) => new File([bytes], 'photo', {type, lastModified: 5})
const box = (type: string, content: string) => {
  const bytes = Uint8Array.from('\0\0\0\0' + type + content, letter => letter.charCodeAt(0))
  new DataView(bytes.buffer).setUint32(0, bytes.length)
  return bytes
}
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it.each([{type: 'image/jpeg', bytes: jpeg}, {type: 'image/heic', bytes: heic}])('takes the place out of a photo and leaves the rest ($type)', async ({type, bytes}) => {
  const before = photo(bytes, type)
  expect(await hasLocation(before)).toBe(true)
  const after = await withoutLocation(before)
  expect(await hasLocation(after)).toBe(false)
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
  const exif = jpeg.slice(new TextDecoder('latin1').decode(jpeg).indexOf('Exif') + 6)
  const webp = new File(['RIFF\0\0\0\0WEBPEXIF\x01\x02\0\0', exif], 'a.webp', {type: 'image/webp'})
  expect(await hasLocation(webp)).toBe(true)
  const after = await withoutLocation(webp)
  expect(await hasLocation(after)).toBe(false)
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
  expect(await hasLocation(after)).toBe(false)
})

it('copes with a video that is cut off or isn’t one', async () => {
  for (const content of ['', 'short', '\0\0\0\0mdat to the end', '\0\0\0\x02moov too small', '\xff\xff\xff\xffmoov too large']) {
    const file = new File([Uint8Array.from(content, letter => letter.charCodeAt(0))], 'a.mov', {type: 'video/quicktime'})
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
  const size = (bytes: number, little = false) => {
    const four = new Uint8Array(4)
    new DataView(four.buffer).setUint32(0, bytes, little)
    return four
  }
  const heads: Record<string, BlobPart[]> = {
    jpeg: [jpeg.slice(0, start - 8), size(exif.length + 8).slice(2), 'Exif\0\0'],
    png: [size(exif.length), 'eXIf'],
    webp: ['RIFF....WEBPEXIF', size(exif.length, true)],
    'webp with the mark of a JPEG': ['RIFF....WEBPEXIF', size(exif.length + 6, true), 'Exif\0\0'],
    avif: [size(0)],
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
  const start = new TextDecoder('latin1').decode(jpeg).indexOf('Exif') + 6
  const after = await withoutLocation(new File(['Exif\0\0II*\0', jpeg.slice(start)], 'photo', {type: 'image/jpeg'}))
  expect(await hasLocation(after)).toBe(false)
})

it('finds the place in raw photos, and in HEIC from programs that leave out the usual mark', async () => {
  const start = new TextDecoder('latin1').decode(jpeg).indexOf('Exif') + 6
  const raw = new File([jpeg.slice(start)], 'raw.dng', {type: 'image/x-adobe-dng'})
  const bare = new File(['....', new Uint8Array(4), jpeg.slice(start)], 'a.heic', {type: 'image/heic'})
  // Browsers don't know most kinds of raw photo, and there are too many to go by the name.
  const unknown = ['a.nef', 'a.cr2', 'a.arw', 'a.tif', 'a'].map(name => new File([jpeg.slice(start)], name))
  for (const file of [raw, bare, ...unknown]) {
    expect(await hasLocation(file)).toBe(true)
    expect(await hasLocation(await withoutLocation(file))).toBe(false)
  }
})

it('finds the place in a PNG, and in EXIF that an editor put into a video', async () => {
  const exif = jpeg.slice(new TextDecoder('latin1').decode(jpeg).indexOf('Exif') + 6)
  const png = new File(['....eXIf', exif], 'a.png', {type: 'image/png'})
  const video = new File([box('moov', 'nothing'), box('uuid', 'Exif\0\0' + String.fromCharCode(...exif))], 'a.mp4', {type: 'video/mp4'})
  for (const file of [png, video]) {
    expect(await hasLocation(file)).toBe(true)
    expect(await hasLocation(await withoutLocation(file))).toBe(false)
  }
})

it('goes by the name when the type says nothing', async () => {
  expect(await hasLocation(new File([jpeg], 'IMG.JPG', {type: 'application/octet-stream'}))).toBe(true)
  expect(await hasLocation(new File([jpeg], 'notes.txt', {type: 'application/octet-stream'}))).toBe(false)
})

it('looks for each way of writing a place in photos and videos alike', async () => {
  const numbers = box('loci', '\0'.repeat(24))
  expect(await hasLocation(new File([await withoutLocation(photo(jpeg, 'image/jpeg')), numbers], 'moving.jpg', {type: 'image/jpeg'}))).toBe(true)
  const xmp = 'exif:GPSLatitude="48,51.5N"'
  for (const parts of [[box('moov', xmp)], [box('moov', 'nothing'), box('mdat', 'x'), box('uuid', xmp)]]) {
    const after = await withoutLocation(new File(parts, 'a.mp4', {type: 'video/mp4'}))
    expect(await text(after)).not.toContain('GPS')
    expect(after.size).toBe(new Blob(parts).size)
  }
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
  // Sending turns HEIC into JPEG, which leaves everything but the picture behind.
  expect(await setUp().location.has(photo(heic, 'image/heic'))).toBe(false)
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
