/** How the picture itself begins in a JPEG, in the ways that browsers know. */
const STARTS = new Set([0xC0, 0xC1, 0xC2])
/** What may come before that, each with its length. With anything else, a browser could go on at another place than this, and find another size. */
const BEFORE = new Set([0xC4, 0xDB, 0xDD, 0xFE, ...Array.from({length: 16}, (_, i) => 0xE0 + i)])

/** How large a picture would be once it's unpacked, from the beginning of its file. Null for what isn't PNG, JPEG or WebP, or is damaged.
 *  Not for GIF: a picture in one can be larger than it says at the beginning. */
export const pictureSize = (bytes: Uint8Array): {width: number; height: number} | null => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const isAt = (at: number, text: string) => [...text].every((char, i) => bytes[at + i] === char.charCodeAt(0))
  const found = (width: number, height: number) => (width > 0 && height > 0 ? {width, height} : null)
  try {
    if (isAt(0, '\x89PNG') && isAt(12, 'IHDR')) return found(view.getUint32(16), view.getUint32(20))
    if (isAt(0, 'RIFF') && isAt(8, 'WEBP')) {
      if (isAt(12, 'VP8 ')) return found(view.getUint16(26, true) & 0x3FFF, view.getUint16(28, true) & 0x3FFF)
      if (isAt(12, 'VP8L')) return found((view.getUint32(21, true) & 0x3FFF) + 1, ((view.getUint32(21, true) >>> 14) & 0x3FFF) + 1)
      if (isAt(12, 'VP8X')) return found((view.getUint32(24, true) & 0xFFFFFF) + 1, (view.getUint32(26, true) >>> 8) + 1)
      return null
    }
    if (!isAt(0, '\xFF\xD8')) return null
    for (let at = 2; bytes[at] === 0xFF;) {
      const kind = bytes[at + 1]
      if (kind === 0xFF) at++ // filling
      else if (STARTS.has(kind)) return found(view.getUint16(at + 7), view.getUint16(at + 5))
      else if (BEFORE.has(kind) && view.getUint16(at + 2) >= 2) at += 2 + view.getUint16(at + 2)
      else return null
    }
  } catch { /* it ends too soon */ }
  return null
}
