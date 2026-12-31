/** The longest side. Also in `media.css`. The small pictures that go out with large ones are twice that, to be sharp (`src/chat/measure.ts`). */
const MAX = 480
const STICKER = 160
/** Room for the controls on top. */
const MIN_SIDE = 72

interface Size {
  width: number
  height: number
}
type Claimed = {[Side in keyof Size]: number | null}

/** The room a picture gets before it's there, so that nothing moves when it arrives. */
export const frameOf = ({width, height}: Claimed, sticker = false): Size | null => {
  if (!width || !height) return null
  const scale = Math.min(1, (sticker ? STICKER : MAX) / Math.max(width, height))
  const side = (value: number) => Math.max(MIN_SIDE, Math.round(value * scale))
  return {width: side(width), height: side(height)}
}
/** A video has a frame also if nobody said its size. */
export const videoFrameOf = (claimed: Claimed): Size => frameOf(claimed) ?? {width: 280, height: 180}

/** What's left around a picture on both sides together (`media.css`). */
const AROUND = 8
/** Without a frame it isn't known before the picture is there, and could be as much as any. */
export const bubbleWidthOf = (frame: Size | null): number => (frame?.width ?? MAX) + AROUND

/** No bubble with a picture is wider than it then, because it may always be 14rem wide (`src/styles.css`). So the time can stand in the
 *  picture's corner. */
const ROOMY = 224 - AROUND
export const isRoomy = (frame: Size | null): boolean => frame !== null && frame.width >= ROOMY
