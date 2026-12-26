const MAX = {width: 320, height: 380}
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

export const formatSize = (bytes: number): string =>
  bytes < 1000 ? `${bytes} B` : bytes < 1_000_000 ? `${Math.round(bytes / 1000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`
