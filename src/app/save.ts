const SHARE = matchMedia('(pointer: coarse)')

/** Puts a file on the device. A phone offers its share sheet, which is how photos get into the
 *  photo library; elsewhere it's a download. */
export const save = async (blob: Blob, name: string) => {
  const file = new File([blob], name, {type: blob.type})
  if (SHARE.matches && navigator.canShare?.({files: [file]})) {
    try {
      return await navigator.share({files: [file]})
    } catch (error) {
      if ((error as Error).name === 'AbortError') return // closed by the person
    }
  }
  const url = URL.createObjectURL(blob)
  Object.assign(document.createElement('a'), {href: url, download: name}).click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
