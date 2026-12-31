import type {PhotoSize} from '@/chat/api'

/** What people choose from. */
export type SentPhotoSize = PhotoSize | 'original'
/** For whoever has never chosen one in Settings. */
export const DEFAULT_PHOTO_SIZE: SentPhotoSize = 'high'
const STORED = 'achat.photo-size'
const isSize = (value: unknown): value is SentPhotoSize => value === 'high' || value === 'small' || value === 'original'

/** What photos are sent as, unless somebody says otherwise for some. Only on this device. */
export const readPhotoSize = (): SentPhotoSize => {
  const kept = localStorage.getItem(STORED)
  return isSize(kept) ? kept : DEFAULT_PHOTO_SIZE
}
/** False if the device has no room for it. */
export const savePhotoSize = (size: SentPhotoSize): boolean => {
  try {
    localStorage.setItem(STORED, size)
    return true
  } catch {
    return false
  }
}
