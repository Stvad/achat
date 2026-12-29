import {DEFAULT_SIZE, type VideoSize} from './plan'

const STORED = 'achat.video-size'
const isSize = (value: unknown): value is VideoSize => value === '1080' || value === '720' || value === 'original'

/** What videos are sent as, unless somebody says otherwise for one. Only on this device. */
export const readVideoSize = (): VideoSize => {
  const kept = localStorage.getItem(STORED)
  return isSize(kept) ? kept : DEFAULT_SIZE
}
/** False if the device has no room for it. */
export const saveVideoSize = (size: VideoSize): boolean => {
  try {
    localStorage.setItem(STORED, size)
    return true
  } catch {
    return false
  }
}
