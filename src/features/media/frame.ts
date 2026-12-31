/** Twice this is as long as the small pictures are that go out with large ones (`src/chat/measure.ts`), so these are sharp on most screens. */
const MAX = {width: 480, height: 480}
const STICKER = {width: 160, height: 160}
/** Room for the controls on top. */
const MIN_SIDE = 72

/** The room a picture gets before it's there, so that nothing moves when it arrives. */
export const frameOf = ({width, height}: {width: number | null; height: number | null}, sticker = false): {width: number; height: number} | null => {
  if (!width || !height) return null
  const max = sticker ? STICKER : MAX
  const scale = Math.min(1, max.width / width, max.height / height)
  const side = (value: number) => Math.max(MIN_SIDE, Math.round(value * scale))
  return {width: side(width), height: side(height)}
}

/** How wide a picture is drawn at most. One whose size nobody said could be as wide as any. */
export const widthOf = (size: Parameters<typeof frameOf>[0]): number => (frameOf(size) ?? MAX).width

/** Narrower ones have no room for the time in a corner. */
const ROOMY = 200
export const isRoomy = (frame: ReturnType<typeof frameOf>): boolean => frame !== null && frame.width >= ROOMY
