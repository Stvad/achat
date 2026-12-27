import type {ChatApi} from './api'
import type {ChatCore} from './core'
import {safeMimeType} from './mimeType'

/** Many faces can show one picture. So one that can't be had isn't asked for by each of them. */
export const TRY_AGAIN_MS = 30_000
/** Twice the largest size shown, for sharp screens. */
const SIZE_PX = 192

export const createPictures = ({engine, onDispose}: ChatCore): ChatApi['pictures'] => {
  const urls = new Map<string, Promise<string>>()
  onDispose(() => urls.forEach(url => void url.then(URL.revokeObjectURL, () => {})))
  // Nobody says what type a picture is, and it comes from a stranger. Without a type a browser
  // still draws PNG, JPEG and the like, but never SVG, which could run script if opened.
  const load = async (picture: string) => URL.createObjectURL(new Blob([await engine.media(picture, SIZE_PX)], {type: safeMimeType(null)}))
  return {
    url: picture => {
      const known = urls.get(picture)
      if (known) return known
      const url = load(picture)
      urls.set(picture, url)
      url.catch(() => setTimeout(() => urls.delete(picture), TRY_AGAIN_MS))
      return url
    },
  }
}
