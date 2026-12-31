import {fewAtOnce} from './fewAtOnce'
import {toJpeg} from './measure'
import {placeAndDateOf, sayPlaceAndDate} from './placeInFile'
import {asText} from './pngText'

export type PhotoSize = 'high' | 'small'
/** What goes out for each size: a JPEG, or the file itself where that wouldn't be much smaller. */
export type MadePhotos = Readonly<Record<PhotoSize, File>>
/** Makes photos smaller before they're sent, one at a time. Null if no size would change anything, or this device can't do it. Says where
 *  and when it was taken if `file` does. Rejects only when `signal` aborts. `onWork` is told `true` when the browser begins to read the picture and
 *  `false` when that has really ended, which can be long after this gave it up. */
export type SmallerPhotos = (file: File, signal: AbortSignal, onWork?: (isAtWork: boolean) => void) => Promise<MadePhotos | null>

/** How many pixels are left. The first is what most phone cameras write, and about the most that iPhones draw. A share of all, and not
 *  of the longer side, or little would be left of a panorama. */
const MOST: Readonly<Record<PhotoSize, number>> = {high: 4096 * 3072, small: 2048 * 1536}
/** Measured with photos from ten phones (docs/decisions/0031-smaller-photos.md). */
const QUALITY = 0.8
/** For PNG, which is mostly pictures of a screen: with less, letters get shadows. */
const SCREEN_QUALITY = 0.92
/** For a HEIC that somebody wants to send as it is. */
const ORIGINAL_QUALITY = 0.9
/** Losing quality for less than this isn't worth it. Nothing is lost in a PNG, so there it takes more. */
const WORTH_IT = {jpeg: 0.8, png: 0.5}
/** Such a file is sent in about a second, and loads whole in the chat (`LIGHT_FILE` in attachments.ts). */
const LIGHT = 500_000
const inTurn = fewAtOnce(1, 20_000)

export const isHeic = ({type}: Blob) => /^image\/hei[cf]$/.test(type)
type Kind = 'jpeg' | 'png' | 'heic'
/** More than what stands before the picture in a photo. */
const HEAD = 2 ** 18
const headOf = async (file: File) => asText(new Uint8Array(await file.slice(0, HEAD).arrayBuffer()))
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
const coloursIn = (head: string): PredefinedColorSpace => (WIDE_COLOURS.test(head) ? 'display-p3' : 'srgb')

type Drawn = {canvas: HTMLCanvasElement; context: CanvasRenderingContext2D}
const canvasOf = (width: number, height: number, options: CanvasRenderingContext2DSettings): Drawn => {
  const canvas = Object.assign(document.createElement('canvas'), {width, height})
  return {canvas, context: canvas.getContext('2d', options)!}
}
/** Safari has little memory for them all, and lets go of it late by itself. After that they stay empty. */
const letGoOf = ({canvas}: Drawn) => { canvas.width = canvas.height = 0 }

const LOOK = 16
/** A few pixels of it all. */
const glance = (source: CanvasImageSource): Uint8ClampedArray => {
  const drawn = canvasOf(LOOK, LOOK, {willReadFrequently: true})
  drawn.context.imageSmoothingQuality = 'medium' // 'high' takes half a second in WebKit
  drawn.context.drawImage(source, 0, 0, LOOK, LOOK)
  const {data} = drawn.context.getImageData(0, 0, LOOK, LOOK)
  letGoOf(drawn)
  return data
}
/** Of 255, on average. The same picture in two sizes is off by a few, and nothing from anything by 63 or more, because it's transparent. */
const MOST_OFF = 40

/** Throws if it isn't all there: without memory left, Safari draws nothing and doesn't say so. */
const draw = (source: ImageBitmap | HTMLCanvasElement, most: number, colorSpace: PredefinedColorSpace): Drawn => {
  const scale = Math.min(1, Math.sqrt(most / (source.width * source.height)))
  const [width, height] = [source.width, source.height].map(side => Math.max(1, Math.round(side * scale)))
  const drawn = canvasOf(width, height, {colorSpace})
  drawn.context.imageSmoothingQuality = 'high'
  drawn.context.drawImage(source, 0, 0, width, height)
  const [before, after] = [glance(source), glance(drawn.canvas)]
  if (before.reduce((sum, level, i) => sum + Math.abs(level - after[i]), 0) / before.length > MOST_OFF) {
    letGoOf(drawn)
    throw new Error('The browser couldn’t draw it.')
  }
  return drawn
}
const read = async (file: File, colorSpace: PredefinedColorSpace): Promise<Drawn> => {
  const bitmap = await createImageBitmap(file, {imageOrientation: 'from-image'})
  try {
    return draw(bitmap, MOST.high, colorSpace)
  } finally {
    bitmap.close()
  }
}
/** A JPEG has no transparency. Only once the picture was compared, or an empty one could pass for a bright photo. */
const putOnWhite = ({canvas: {width, height}, context}: Drawn) => {
  context.globalCompositeOperation = 'destination-over'
  context.fillStyle = '#fff'
  context.fillRect(0, 0, width, height)
}
const write = async (file: File, {canvas}: Drawn, quality: number): Promise<File> => {
  const jpeg = await toJpeg(canvas, quality)
  if (!jpeg) throw new Error('The browser couldn’t write it.')
  return new File([jpeg], `${file.name.replace(/\.(?:hei[cf]|png|jpe?g)$/i, '')}.jpg`, {type: 'image/jpeg', lastModified: file.lastModified})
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

const make = async (file: File, kind: Kind, colorSpace: PredefinedColorSpace): Promise<MadePhotos | null> => {
  const large = await read(file, colorSpace)
  const all = [large]
  try {
    if (kind === 'png' && !isOpaque(large)) return null
    if (kind === 'heic') putOnWhite(large)
    const said = await placeAndDateOf(file)
    const written = async (drawn: Drawn): Promise<File> => {
      const jpeg = await write(file, drawn, kind === 'png' ? SCREEN_QUALITY : QUALITY)
      // Few can show HEIC, so there it doesn't matter how large that is.
      if (kind !== 'heic' && jpeg.size > file.size * WORTH_IT[kind]) return file
      return said ? sayPlaceAndDate(jpeg, said) : jpeg
    }
    const high = await written(large)
    const {width, height} = large.canvas
    if (width * height <= MOST.small) return high === file ? null : {high, small: high}
    all.push(draw(large.canvas, MOST.small, colorSpace))
    const small = await written(all[1])
    return high === file && small === file ? null : {high, small}
  } finally {
    all.forEach(letGoOf)
  }
}

export const smallerPhotos: SmallerPhotos = (file, signal, onWork) => {
  const making = inTurn(async () => {
    signal.throwIfAborted()
    const head = await headOf(file)
    const kind = kindOf(file, head)
    if (!kind || (kind !== 'heic' && file.size <= LIGHT)) return null
    onWork?.(true)
    return make(file, kind, coloursIn(head)).finally(() => onWork?.(false))
  }).catch((error: unknown) => {
    signal.throwIfAborted()
    console.warn('A photo goes as it is', error)
    return null
  })
  // Whoever gave it up needn't wait for its turn.
  return Promise.race([making, new Promise<never>((_, reject) => {
    const stop = () => reject(signal.reason as Error)
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, {once: true})
  })])
}

/** iPhones store photos as HEIC, which Android and most browsers can't show. A device that can read one sends a JPEG instead, with nearly
 *  all that's in it. Never fails. */
export const showable = async (file: File): Promise<File> => {
  if (!isHeic(file)) return file
  try {
    return await inTurn(async () => {
      const drawn = await read(file, coloursIn(await headOf(file)))
      try {
        putOnWhite(drawn)
        const [jpeg, said] = [await write(file, drawn, ORIGINAL_QUALITY), await placeAndDateOf(file)]
        return said ? sayPlaceAndDate(jpeg, said) : jpeg
      } finally {
        letGoOf(drawn)
      }
    })
  } catch (error) {
    console.warn('Sending a photo as it is, because it can’t be read here', error)
    return file
  }
}
