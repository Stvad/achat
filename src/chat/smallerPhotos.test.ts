import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {heic, jpeg, joined, latin1, png, pngChunk} from './photos.testing'
import {hasLocation} from './placeInFile'
import {smallerPhotos} from './smallerPhotos'

// Nothing here can draw, so this stands in for it. What browsers make of real photos is in scripts/browser/photo-size.scenario.mjs.

/** What the photo is like that's decoded next. */
let photo: {width: number; height: number; grey: number; alpha: number}
/** How many bytes a JPEG takes for each pixel, at the best quality. */
let bytesPerPixel: number
/** The browser draws nothing on anything this large. */
let blankFrom: number
interface Drawing {width: number; height: number; grey: number; alpha: number; drew: string; colorSpace: string | undefined}
let canvases: Drawing[]
const canvas = () => {
  const drawing = {width: 0, height: 0, grey: 0, alpha: 0, drew: '', colorSpace: undefined as string | undefined}
  canvases.push(drawing)
  return Object.assign(drawing, {
    getContext: (_kind: string, options?: {colorSpace?: string}) => {
      drawing.colorSpace = options?.colorSpace
      return {
        fillRect: () => Object.assign(drawing, {grey: 255, alpha: 255}),
        drawImage: ({grey, alpha}: Drawing, _x: number, _y: number, width: number, height: number) => {
          if (width * height < blankFrom) Object.assign(drawing, {grey, alpha: Math.max(alpha, drawing.alpha), drew: `${width}×${height}`})
        },
        getImageData: (_x: number, _y: number, width: number, height: number) => {
          const data = new Uint8ClampedArray(width * height * 4).fill(drawing.grey)
          for (let at = 3; at < data.length; at += 4) data[at] = drawing.alpha
          return {data}
        },
      }
    },
    toBlob: (done: (blob: Blob) => void, type: string, quality: number) => done(new Blob([Uint8Array.of(0xff, 0xd8, 0xff, 0xdb), new Uint8Array(Math.round(drawing.width * drawing.height * bytesPerPixel * quality))], {type})),
  })
}
const MB = 1_000_000
const close = vi.fn()
beforeEach(() => {
  photo = {width: 4000, height: 3000, grey: 90, alpha: 255}
  bytesPerPixel = 0.1
  blankFrom = Infinity
  canvases = []
  vi.stubGlobal('document', {createElement: canvas})
  vi.stubGlobal('createImageBitmap', async () => ({...photo, close}))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  close.mockReset()
})

const never = () => new AbortController().signal
const padded = (bytes: Uint8Array, size: number, name = 'a.jpeg', type = 'image/jpeg') => new File([joined(bytes), new Uint8Array(size)], name, {type, lastModified: 5})
const made = (file: File) => smallerPhotos(file, never())
const drawn = () => canvases.map(({drew}) => drew).filter(size => size !== '16×16')
const bytesIn = async (file: File) => new TextDecoder('latin1').decode(await file.arrayBuffer())

it('makes two sizes of a photo at once, and says when and where it was taken', async () => {
  const both = (await made(padded(jpeg, 4 * MB)))!
  expect(drawn()).toEqual(['4000×3000', '2048×1536'])
  expect([both.high.size, both.small.size].map(size => Math.round(size / 10_000))).toEqual([96, 25])
  for (const one of [both.high, both.small]) {
    expect([one.name, one.type, one.lastModified, await hasLocation(one)]).toEqual(['a.jpg', 'image/jpeg', 5, true])
    expect(await bytesIn(one)).toContain('2026:12:25 10:11:12')
  }
})

it.each([
  {about: 'a camera with 48 million pixels', width: 8064, height: 6048, sizes: ['4096×3072', '2048×1536']},
  {about: 'a panorama', width: 16000, height: 4000, sizes: ['7094×1774', '3547×887']},
  {about: 'one that’s small already', width: 1536, height: 2048, sizes: ['1536×2048']},
])('never makes it larger, and keeps its shape: $about', async ({width, height, sizes}) => {
  Object.assign(photo, {width, height})
  const both = (await made(padded(jpeg, 9 * MB)))!
  expect(drawn()).toEqual(sizes)
  expect(both.high === both.small).toBe(sizes.length === 1)
})

it('leaves alone what wouldn’t get much smaller', async () => {
  expect(await made(padded(jpeg, 490_000)), 'light already').toBeNull()
  bytesPerPixel = 0.3
  const file = padded(jpeg, 3.5 * MB)
  const {high, small} = (await made(file))! // 2.9 and 0.75 MB
  expect(high).toBe(file)
  expect(small.size).toBeLessThan(MB)
  bytesPerPixel = 3
  expect(await made(file)).toBeNull()
})

it('keeps a PNG unless a JPEG is less than half as large and hides nothing', async () => {
  Object.assign(photo, {width: 1080, height: 2400})
  const screen = padded(new Uint8Array(await png().arrayBuffer()), 2 * MB, 'screen.png', 'image/png')
  expect((await made(screen))!.high).toMatchObject({name: 'screen.jpg', type: 'image/jpeg'})
  bytesPerPixel = 0.5
  expect(await made(screen), 'text').toBeNull()
  bytesPerPixel = 0.1
  photo.alpha = 254
  expect(await made(screen), 'transparent').toBeNull()
})

it('leaves what moves, and any other kind, whatever it’s called', async () => {
  const moving = new Uint8Array(await png(pngChunk('acTL', latin1('\0\0\0\x02\0\0\0\0'))).arrayBuffer())
  for (const bytes of [moving, latin1('GIF89a'), latin1('RIFF\0\0\0\0WEBPVP8X')]) expect(await made(padded(bytes, 5 * MB))).toBeNull()
  expect(canvases).toEqual([])
})

it('makes a JPEG of any HEIC, because few can show that', async () => {
  const both = (await made(padded(heic, 0, 'IMG_1.HEIC', 'image/heic')))!
  expect([both.high.name, both.small.name, await hasLocation(both.high)]).toEqual(['IMG_1.jpg', 'IMG_1.jpg', true])
})

it('keeps the colours that only newer screens have', async () => {
  const spaces = async (name: string) => {
    canvases = []
    await made(padded(joined(jpeg, latin1(name)), 4 * MB))
    return canvases.filter(({drew}) => drew !== '16×16').map(({colorSpace}) => colorSpace)
  }
  expect(await spaces([...'Display P3'].join('\0'))).toEqual(['display-p3', 'display-p3'])
  expect(await spaces('sRGB')).toEqual(['srgb', 'srgb'])
})

it('never gives a photo that the browser didn’t draw, and lets go of its memory', async () => {
  photo.grey = 10
  blankFrom = 4 * MB
  expect(await made(padded(jpeg, 4 * MB))).toBeNull()
  blankFrom = Infinity
  expect(await made(padded(jpeg, 4 * MB))).not.toBeNull()
  expect(canvases.map(({width, height}) => width + height)).toEqual(canvases.map(() => 0))
  expect(close).toHaveBeenCalledTimes(2)
  vi.stubGlobal('createImageBitmap', async () => { throw new Error('The source image could not be decoded.') })
  expect(await made(padded(jpeg, 4 * MB))).toBeNull()
})

it('makes one at a time, and goes on after one that never ends or isn’t wanted any more', async () => {
  vi.useFakeTimers()
  let decoding = 0
  vi.stubGlobal('createImageBitmap', () => {
    decoding++
    return new Promise(() => {})
  })
  const [begun, gone] = [vi.fn(), new AbortController()]
  const first = made(padded(jpeg, 4 * MB))
  const second = smallerPhotos(padded(jpeg, 4 * MB), gone.signal, begun)
  const third = smallerPhotos(padded(jpeg, 4 * MB), never(), begun)
  gone.abort(new Error('taken out'))
  await expect(second).rejects.toThrow('taken out')
  await vi.waitFor(() => expect(decoding).toBe(1))
  expect(begun).not.toHaveBeenCalled()
  vi.stubGlobal('createImageBitmap', async () => ({...photo, close}))
  await vi.advanceTimersByTimeAsync(20_000)
  expect(await first).toBeNull()
  expect(await third).not.toBeNull()
  expect(begun).toHaveBeenCalledOnce()
})
