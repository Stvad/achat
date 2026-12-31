import {asJpeg, isHeic, letGoOf, toJpeg} from './measure'
import {withPlaceAndDateOf} from './placeInFile'
import {asText} from './pngText'
import {within} from './until'

export type PhotoSize = 'high' | 'small'
/** What goes out for each size: a JPEG, or the file itself where that wouldn't be much smaller. */
export type MadePhotos = Readonly<Record<PhotoSize, File>>
/** Makes photos smaller before they're sent, one at a time. Null if no size would change anything, or this device can't do it. Says where
 *  and when it was taken if `file` does. Rejects only when `signal` aborts. `onBegin` is told once it's its turn. */
export type SmallerPhotos = (file: File, signal: AbortSignal, onBegin?: () => void) => Promise<MadePhotos | null>

/** How many pixels are left. The first is what most phone cameras write, and about the most that iPhones draw. A share of all, and not
 *  of the longer side, or little would be left of a panorama. */
const MOST: Readonly<Record<PhotoSize, number>> = {high: 4096 * 3072, small: 2048 * 1536}
/** Measured with photos from ten phones (docs/decisions/0031-smaller-photos.md). */
const QUALITY = 0.8
/** For PNG, which is mostly pictures of a screen: with less, letters get shadows. */
const SCREEN_QUALITY = 0.92
/** Losing quality for less than this isn't worth it. Nothing is lost in a PNG, so there it takes more. */
const WORTH_IT = {jpeg: 0.8, png: 0.5}
/** Such a file is sent in about a second, and loads whole in the chat (`LIGHT_FILE` in attachments.ts). */
const LIGHT = 500_000
const GIVE_UP_MS = 20_000

type Kind = 'jpeg' | 'png' | 'heic'
/** What stands before the picture in a photo: more than enough for its colours. */
const HEAD = 2 ** 18
/** By how it begins, because the name and the type can be wrong. Null for what stays as it is, such as moving pictures. */
const kindOf = (file: File, head: string): Kind | null => {
  if (isHeic(file)) return 'heic'
  if (head.startsWith('\xff\xd8')) return 'jpeg'
  if (!/^[^]PNG\r\n/.test(head)) return null
  const [moves, picture] = [head.indexOf('acTL'), head.indexOf('IDAT')]
  return moves !== -1 && (picture === -1 || moves < picture) ? null : 'png'
}
/** What iPhones and many others write: more colours than a canvas has by itself. The name is written with two bytes a letter, or one. */
const WIDE_COLOURS = new RegExp([...'Display P3'].join('\\0?'))

const pixelsOf = (canvas: HTMLCanvasElement, options?: CanvasRenderingContext2DSettings) => canvas.getContext('2d', options)!
const LOOK = 16
/** A few pixels of it all. */
const glance = (source: CanvasImageSource): Uint8ClampedArray => {
  const canvas = Object.assign(document.createElement('canvas'), {width: LOOK, height: LOOK})
  const context = pixelsOf(canvas, {willReadFrequently: true})
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, 0, 0, LOOK, LOOK)
  const {data} = context.getImageData(0, 0, LOOK, LOOK)
  letGoOf(canvas)
  return data
}
/** Of 255, on average. The same picture in two sizes is off by a few. */
const MOST_OFF = 40

type Drawn = {canvas: HTMLCanvasElement; context: CanvasRenderingContext2D}
/** Throws if it isn't all there: without memory left, Safari draws nothing and doesn't say so. */
const draw = (source: ImageBitmap | HTMLCanvasElement, most: number, colorSpace: PredefinedColorSpace, isOnWhite: boolean): Drawn => {
  const scale = Math.min(1, Math.sqrt(most / (source.width * source.height)))
  const [width, height] = [source.width, source.height].map(side => Math.max(1, Math.round(side * scale)))
  const canvas = Object.assign(document.createElement('canvas'), {width, height})
  const context = pixelsOf(canvas, {colorSpace})
  context.imageSmoothingQuality = 'high'
  if (isOnWhite) { // a JPEG has no transparency
    context.fillStyle = '#fff'
    context.fillRect(0, 0, width, height)
  }
  context.drawImage(source, 0, 0, width, height)
  const [before, after] = [glance(source), glance(canvas)]
  if (before.reduce((sum, level, i) => sum + Math.abs(level - after[i]), 0) / before.length > MOST_OFF) {
    letGoOf(canvas)
    throw new Error('The browser couldn’t draw it.')
  }
  return {canvas, context}
}

const ROWS = 256
/** Read in parts, or it would take as much memory again. */
const isOpaque = ({canvas: {width, height}, context}: Drawn): boolean => {
  for (let top = 0; top < height; top += ROWS) {
    const {data} = context.getImageData(0, top, width, Math.min(ROWS, height - top))
    for (let at = 3; at < data.length; at += 4) if (data[at] !== 255) return false
  }
  return true
}

const make = async (file: File): Promise<MadePhotos | null> => {
  const head = asText(new Uint8Array(await file.slice(0, HEAD).arrayBuffer()))
  const kind = kindOf(file, head)
  if (!kind || (kind !== 'heic' && file.size <= LIGHT)) return null
  const colorSpace = WIDE_COLOURS.test(kind === 'heic' ? asText(new Uint8Array(await file.arrayBuffer())) : head) ? 'display-p3' : 'srgb'
  const bitmap = await createImageBitmap(file, {imageOrientation: 'from-image'})
  const drawn: Drawn[] = []
  try {
    drawn.push(draw(bitmap, MOST.high, colorSpace, kind !== 'png'))
    if (kind === 'png' && !isOpaque(drawn[0])) return null
    const written = async ({canvas}: Drawn): Promise<File> => {
      const jpeg = await toJpeg(canvas, kind === 'png' ? SCREEN_QUALITY : QUALITY)
      if (!jpeg) throw new Error('The browser couldn’t write it.')
      // Almost nothing outside of Apple's can show HEIC, so there it doesn't matter how large that is.
      return kind === 'heic' || jpeg.size <= file.size * WORTH_IT[kind] ? withPlaceAndDateOf(file, asJpeg(file, jpeg)) : file
    }
    const high = await written(drawn[0])
    const isSmall = drawn[0].canvas.width * drawn[0].canvas.height <= MOST.small
    if (!isSmall) drawn.push(draw(drawn[0].canvas, MOST.small, colorSpace, false))
    const small = isSmall ? high : await written(drawn[1])
    return high === file && small === file ? null : {high, small}
  } finally {
    bitmap.close()
    drawn.forEach(({canvas}) => letGoOf(canvas))
  }
}

let last: Promise<unknown> = Promise.resolve()
export const smallerPhotos: SmallerPhotos = (file, signal, onBegin) => {
  const making = last.then(async () => {
    signal.throwIfAborted()
    onBegin?.()
    try {
      return await within(GIVE_UP_MS, make(file), 'It took too long.')
    } catch (error) {
      console.warn('A photo goes as it is', error)
      return null
    }
  })
  last = making.catch(() => {})
  // Whoever gave it up needn't wait for its turn.
  return Promise.race([making, new Promise<never>((_, reject) => {
    const stop = () => reject(signal.reason as Error)
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, {once: true})
  })])
}
