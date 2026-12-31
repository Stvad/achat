const SIDE_PX = 512

/** The middle of a picture, as large as it fits. */
export const drawSquare = (context: Pick<CanvasDrawImage, 'drawImage'>, picture: ImageBitmap, side: number): void => {
  const cut = Math.min(picture.width, picture.height)
  context.drawImage(picture, (picture.width - cut) / 2, (picture.height - cut) / 2, cut, cut, 0, 0, side, side)
}

/** A square cut from the middle of a picture. Drawing it again also drops what cameras add to
 *  the file, such as where it was taken. */
export const toSquarePicture = async (file: Blob): Promise<Blob> => {
  const picture = await createImageBitmap(file).catch(() => { throw new Error('This file isn’t a picture that can be used here.') })
  try {
    const side = Math.min(picture.width, picture.height, SIDE_PX)
    const canvas = new OffscreenCanvas(side, side)
    drawSquare(canvas.getContext('2d')!, picture, side)
    return await canvas.convertToBlob({type: 'image/png'})
  } finally {
    picture.close()
  }
}
