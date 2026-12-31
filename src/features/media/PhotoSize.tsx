import {useChat} from '@/app/context'
import type {MadePhotos} from '@/chat/api'
import {formatSize} from '../format'
import {readPhotoSize, savePhotoSize, type SentPhotoSize} from './photoSetting'
import {SizeChoice, SizeSetting, type SizeOption} from './SizeChoice'
import {outgoing, stagingOf, type Staged} from './staging'

const SIZES: readonly SizeOption<SentPhotoSize>[] = [
  {id: 'high', label: 'High quality', about: 'Hard to tell from the original, also when you zoom in. Mostly 1 to 2 MB.'},
  {id: 'small', label: 'Smaller', about: 'Fine on a screen, with less to zoom in on. Mostly half a MB.'},
  {id: 'original', label: 'Original', about: 'As your camera made it, mostly 2 to 8 MB. Only HEIC becomes a JPEG, because few apps can show it.'},
]

const hasSizes = (item: Staged): item is Staged & {photo: MadePhotos} => item.photo !== null
/** What becomes a JPEG on the way whatever is chosen, so its own size would be wrong. */
const isRewritten = ({file}: Staged) => /^image\/hei[cf]$/.test(file.type)

/** For what's about to be sent: how large its photos go out. */
export const PhotoSizes = ({roomId, items, size, disabled}: {roomId: string; items: readonly Staged[]; size: SentPhotoSize; disabled: boolean}) => {
  const staging = stagingOf(useChat())
  const photos = items.filter(hasSizes)
  if (!photos.length) return null
  const options = SIZES.map(({id, label}) => {
    const isKnown = id !== 'original' || !photos.some(isRewritten)
    return {id, words: isKnown ? `${label}, ${formatSize(photos.reduce((sum, item) => sum + outgoing(item, id).size, 0))}` : label}
  })
  return <SizeChoice title={photos.length > 1 ? 'Size of the photos' : 'Size of the photo'} before={items.some(({video}) => video) ? 'Photos: ' : ''} options={options} size={size} disabled={disabled} onChoose={size => staging.setPhotoSize(roomId, size)} />
}

export const PhotoSetting = () => (
  <SizeSetting title="Photos you send" name="photo-size" options={SIZES} read={readPhotoSize} save={savePhotoSize}>
    <p className="quiet">achat does this before they’re sent. Screenshots with text, drawings and GIFs mostly stay as they are. You can choose again each time. Only for this device.</p>
  </SizeSetting>
)
