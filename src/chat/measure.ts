import {encode} from 'blurhash'
import type {AttachmentThumbnail} from '@/engine/engine'
import {withPlaceAndDateOf} from './placeInFile'

/** What other apps want to know about a picture, video or sound before downloading it. */
export interface Measured {
  width: number | null
  height: number | null
  duration_ms: number | null
  blurhash: string | null
  thumbnail: AttachmentThumbnail | null
}

export const UNMEASURED: Measured = {width: null, height: null, duration_ms: null, blurhash: null, thumbnail: null}
/** Twice the longest side of a picture in a chat (`src/features/media/frame.ts`). */
export const THUMBNAIL_PX = 960
/** A smaller picture needs no thumbnail. */
const SMALL_FILE = 150_000
const BLUR_PX = 32
const GIVE_UP_MS = 10_000

const draw = (source: CanvasImageSource, width: number, height: number) => {
  const canvas = Object.assign(document.createElement('canvas'), {width, height})
  const context = canvas.getContext('2d', {willReadFrequently: true})!
  context.fillStyle = '#fff' // a JPEG has no transparency
  context.fillRect(0, 0, width, height)
  context.drawImage(source, 0, 0, width, height)
  return {canvas, context}
}

export const toJpeg = (canvas: HTMLCanvasElement, quality: number) => new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))

export const fitInside = (width: number, height: number, side: number) => {
  const scale = Math.min(1, side / Math.max(width, height))
  return {width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale))}
}

const picture = async (source: CanvasImageSource, width: number, height: number, withThumbnail: boolean): Promise<Measured> => {
  const small = fitInside(width, height, BLUR_PX)
  const {data} = draw(source, small.width, small.height).context.getImageData(0, 0, small.width, small.height)
  const [x, y] = width >= height ? [4, 3] : [3, 4]
  const measured = {...UNMEASURED, width, height, blurhash: encode(data, small.width, small.height, x, y)}
  if (!withThumbnail) return measured
  const size = fitInside(width, height, THUMBNAIL_PX)
  const {canvas} = draw(source, size.width, size.height)
  const file = await toJpeg(canvas, 0.8)
  return {...measured, thumbnail: file && {file, ...size}}
}

const image = async (file: Blob): Promise<Measured> => {
  const bitmap = await createImageBitmap(file, {imageOrientation: 'from-image'})
  try {
    return await picture(bitmap, bitmap.width, bitmap.height, file.size > SMALL_FILE)
  } finally {
    bitmap.close()
  }
}

/** What it comes to, or `otherwise` if it fails or takes too long. Work that may never end has to let
 *  go of what it holds when `signal` aborts. */
const within = async <T>(ms: number, work: (signal: AbortSignal) => Promise<T>, otherwise: T): Promise<T> => {
  const late = new AbortController()
  let timer
  try {
    return await Promise.race([work(late.signal), new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('It took too long.')), ms)))])
  } catch (error) {
    console.warn('Sending a file without everything about it', error)
    return otherwise
  } finally {
    clearTimeout(timer)
    late.abort()
  }
}

const reached = (element: HTMLMediaElement, event: string, signal: AbortSignal) => new Promise((resolve, reject) => {
  signal.addEventListener('abort', () => reject(new Error('It took too long.')), {once: true})
  element.addEventListener(event, resolve, {once: true})
  element.addEventListener('error', () => reject(new Error('This device can’t play it.')), {once: true})
})

const FRAME_MS = 4000

const played = async (file: Blob, kind: 'video' | 'audio', signal: AbortSignal): Promise<Measured> => {
  const element = document.createElement(kind)
  const url = URL.createObjectURL(file)
  try {
    element.preload = 'auto'
    element.muted = true
    element.setAttribute('playsinline', '')
    element.src = url
    await reached(element, 'loadedmetadata', signal)
    const measured = {...UNMEASURED, duration_ms: Number.isFinite(element.duration) ? Math.round(element.duration * 1000) || null : null}
    if (!(element instanceof HTMLVideoElement) || !element.videoWidth) return measured
    const {videoWidth: width, videoHeight: height} = element
    // Has to play: an iPhone loads no frame of an MP4 that waits at its start, so `loadeddata` never comes.
    const drawn = new Promise(resolve => element.requestVideoFrameCallback(resolve))
    const frame = () => element.play().then(() => drawn).then(() => picture(element, width, height, true))
    const size = {...measured, width, height}
    return {...size, ...await within(FRAME_MS, frame, size), duration_ms: measured.duration_ms}
  } finally {
    element.pause()
    element.removeAttribute('src')
    element.load()
    URL.revokeObjectURL(url)
  }
}

/** Safari has little memory for them all, and lets go of it late by itself. After that they stay empty. */
export const letGoOf = (canvas: HTMLCanvasElement) => { canvas.width = canvas.height = 0 }

export const isHeic = ({type}: Blob) => /^image\/hei[cf]$/.test(type)
const HEIC_PX = 4096

export const asJpeg = (file: File, jpeg: Blob) => new File([jpeg], `${file.name.replace(/\.(?:hei[cf]|png|jpe?g)$/i, '')}.jpg`, {type: 'image/jpeg', lastModified: file.lastModified})

/** iPhones store photos as HEIC, which Android and most browsers can't show. A device that can read
 *  one sends a JPEG instead, which says where and when it was taken if `file` does. */
export const showable = async (file: File): Promise<File> => {
  if (!isHeic(file)) return file
  try {
    const bitmap = await createImageBitmap(file, {imageOrientation: 'from-image'})
    const size = fitInside(bitmap.width, bitmap.height, HEIC_PX) // iPhones refuse to draw much more
    const {canvas} = draw(bitmap, size.width, size.height)
    bitmap.close()
    const jpeg = await toJpeg(canvas, 0.9)
    letGoOf(canvas)
    return jpeg ? await withPlaceAndDateOf(file, asJpeg(file, jpeg)) : file
  } catch (error) {
    console.warn('Sending a photo as it is, because it can’t be read here', error)
    return file
  }
}

/** Never fails: a file nobody here can open is still worth sending. */
export const measure = (file: Blob): Promise<Measured> => {
  const kind = file.type.split('/')[0]
  if (kind === 'image') return within(GIVE_UP_MS, () => image(file), UNMEASURED)
  if (kind === 'video' || kind === 'audio') return within(GIVE_UP_MS, signal => played(file, kind, signal), UNMEASURED)
  return Promise.resolve(UNMEASURED)
}
