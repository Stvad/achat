/** How a picture lies in the viewer: enlarged by `scale` around the middle, then moved. */
export interface View {
  scale: number
  x: number
  y: number
}
export const FIT: View = {scale: 1, x: 0, y: 0}
const MAX_SCALE = 8

interface Size {
  width: number
  height: number
}

/** Keeps the picture's edges at or outside the screen's, or the picture in the middle where it's smaller. */
export const keepInside = ({scale, x, y}: View, picture: Size, screen: Size): View => {
  const limit = (value: number, size: number, room: number) => {
    const most = Math.max(0, (size * scale - room) / 2)
    return Math.min(most, Math.max(-most, value))
  }
  return {scale, x: limit(x, picture.width, screen.width), y: limit(y, picture.height, screen.height)}
}

/** Enlarges so that what's under `at` stays there. `at` counts from the middle of the screen. */
export const zoomAt = (view: View, factor: number, at: {x: number; y: number}): View => {
  const scale = Math.min(MAX_SCALE, Math.max(1, view.scale * factor))
  const by = scale / view.scale
  return {scale, x: at.x - (at.x - view.x) * by, y: at.y - (at.y - view.y) * by}
}
