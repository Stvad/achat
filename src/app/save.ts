import {documentName} from '@/chat/words'

const SHARE = matchMedia('(pointer: coarse)')

/** Puts a file on the device. A phone offers its share sheet, which is how photos get into the
 *  photo library; elsewhere it's a download. Says whether it's in the downloads:
 *  where a shared file went, nobody tells us. */
export const save = async (blob: Blob, given: string): Promise<boolean> => {
  const name = documentName(given)
  const file = new File([blob], name, {type: blob.type})
  if (SHARE.matches && navigator.canShare?.({files: [file]})) {
    try {
      await navigator.share({files: [file]})
      return false
    } catch (error) {
      if ((error as Error).name === 'AbortError') return false // closed by the person
    }
  }
  const url = URL.createObjectURL(blob)
  Object.assign(document.createElement('a'), {href: url, download: name}).click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return true
}
