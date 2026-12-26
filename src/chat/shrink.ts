const SIDE_PX = 512

/** A square cut from the middle of a picture. Drawing it again also drops what cameras add to
 *  the file, such as where it was taken. */
export const toSquarePicture = async (file: Blob): Promise<Blob> => {
  const picture = await createImageBitmap(file).catch(() => { throw new Error('This file isn’t a picture that can be used here.') })
  try {
    const cut = Math.min(picture.width, picture.height)
    const side = Math.min(cut, SIDE_PX)
    const canvas = Object.assign(document.createElement('canvas'), {width: side, height: side})
    canvas.getContext('2d')!.drawImage(picture, (picture.width - cut) / 2, (picture.height - cut) / 2, cut, cut, 0, 0, side, side)
    return await new Promise((resolve, reject) =>
      canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('The picture couldn’t be prepared.'))), 'image/png'))
  } finally {
    picture.close()
  }
}
