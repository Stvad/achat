import type {PhotoSize} from '@/chat/api'
import {keptSize} from './keptSize'

/** What people choose from. */
export type SentPhotoSize = PhotoSize | 'original'
/** For whoever has never chosen one in Settings. */
export const DEFAULT_PHOTO_SIZE: SentPhotoSize = 'high'
/** What photos are sent as, unless somebody says otherwise for some. */
export const {read: readPhotoSize, save: savePhotoSize} = keptSize<SentPhotoSize>('achat.photo-size', ['high', 'small', 'original'], DEFAULT_PHOTO_SIZE)
