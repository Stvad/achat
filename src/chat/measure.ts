import {encode} from 'blurhash'

/** What other apps want to know about a picture, video or sound before downloading it. */
export interface Measured {
  width: number | null
  height: number | null
  duration_ms: number | null
  blurhash: string | null
  thumbnail: Thumbnail | null
}
export interface Thumbnail {
  /** A JPEG: the engine declares it as one. */
  file: Blob
  width: number
  height: number
}

export const UNMEASURED: Measured = {width: null, height: null, duration_ms: null, blurhash: null, thumbnail: null}
const THUMBNAIL_PX = 800
/** A smaller picture needs no thumbnail. */
const SMALL_FILE = 150_000
const BLUR_PX = 32
const GIVE_UP_MS = 8000

const draw = (source: CanvasImageSource, width: number, height: number) => {
  const canvas = Object.assign(document.createElement('canvas'), {width, height})
  const context = canvas.getContext('2d', {willReadFrequently: true})!
  context.fillStyle = '#fff' // a JPEG has no transparency
  context.fillRect(0, 0, width, height)
  context.drawImage(source, 0, 0, width, height)
  return {canvas, context}
}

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
  const file = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.8))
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

const played = async (file: Blob, kind: 'video' | 'audio'): Promise<Measured> => {
  const element = document.createElement(kind)
  const url = URL.createObjectURL(file)
  try {
    await new Promise((resolve, reject) => {
      element.addEventListener(kind === 'video' ? 'loadeddata' : 'loadedmetadata', resolve, {once: true})
      element.addEventListener('error', () => reject(new Error('This device can’t play it.')), {once: true})
      element.preload = 'auto'
      element.muted = true
      element.setAttribute('playsinline', '')
      element.src = url
      element.load()
    })
    const duration_ms = Number.isFinite(element.duration) ? Math.round(element.duration * 1000) || null : null
    if (!(element instanceof HTMLVideoElement) || !element.videoWidth) return {...UNMEASURED, duration_ms}
    return {...await picture(element, element.videoWidth, element.videoHeight, true), duration_ms}
  } finally {
    element.removeAttribute('src')
    element.load()
    URL.revokeObjectURL(url)
  }
}

/** Never fails: a file nobody here can open is still worth sending. */
export const measure = async (file: Blob): Promise<Measured> => {
  const kind = file.type.split('/')[0]
  const measuring = kind === 'image' ? image(file) : kind === 'video' || kind === 'audio' ? played(file, kind) : Promise.resolve(UNMEASURED)
  let timer
  const tooLong = new Promise<Measured>(resolve => (timer = setTimeout(resolve, GIVE_UP_MS, UNMEASURED)))
  try {
    return await Promise.race([measuring, tooLong])
  } catch (error) {
    console.warn('Sending a file without its size or a thumbnail', error)
    return UNMEASURED
  } finally {
    clearTimeout(timer)
  }
}
