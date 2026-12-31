// PNG has parts with text, which can be compressed, so what they say can't be overwritten in place. Its
// parts don't point at each other, so one can get longer, shorter or go. Each has a checksum, and programs
// may refuse a file with a wrong one.

const SIGNATURE = 8
/** Its length and its kind stand before what's in a part, and a checksum after it. */
const [HEAD, TAIL] = [8, 4]
const TEXTS = ['tEXt', 'zTXt', 'iTXt']
const PIXELS = ['IDAT', 'fdAT']
/** In all texts of a file, which is more than any camera or editor writes. A small file can unpack to more
 *  than a phone has memory. */
const MOST_UNPACKED = 4_000_000

/** One character for each byte, so that places in the text are places in the bytes. The characters
 *  aren't always the bytes: what's called latin1 here has others for 0x80 to 0x9f. */
export const asText = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes)

export const joined = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const all = new Uint8Array(parts.reduce((sum, {length}) => sum + length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}

const through = async (bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream, most = Infinity): Promise<Uint8Array<ArrayBuffer>> => {
  const parts: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader()
  for (;;) {
    const {done, value} = await reader.read()
    if (done) return joined(...parts)
    size += value.length
    if (size > most) {
      void reader.cancel().catch(() => {})
      throw new Error('That is too much text.')
    }
    parts.push(value)
  }
}

/** Where the text begins, and whether it's compressed. */
const layout = (kind: string, part: Uint8Array): {keyword: string; start: number; packed: boolean} => {
  const endOf = (from: number) => {
    const end = part.indexOf(0, from)
    if (end < 0) throw new Error('That is no text.')
    return end
  }
  const keywordEnd = endOf(0)
  const keyword = asText(part.subarray(0, keywordEnd))
  if (kind === 'tEXt') return {keyword, start: keywordEnd + 1, packed: false}
  if (kind === 'zTXt') return {keyword, start: keywordEnd + 2, packed: true}
  // Its language and the keyword in that language come before the text.
  return {keyword, start: endOf(endOf(keywordEnd + 3) + 1) + 1, packed: part[keywordEnd + 1] === 1}
}

/** Whether a PNG has several pictures. That's said somewhere before the first, in a part of its own, and what's written before that can be long. */
export const isMovingPng = async (file: Blob): Promise<boolean> => {
  for (let at = SIGNATURE; at + HEAD <= file.size;) {
    const head = await file.slice(at, at + HEAD).arrayBuffer()
    const kind = asText(new Uint8Array(head, 4))
    if (kind === 'acTL' || PIXELS.includes(kind)) return kind === 'acTL'
    at += HEAD + new DataView(head).getUint32(0) + TAIL
  }
  return false
}

const checksum = (bytes: Uint8Array): number => {
  let sum = ~0
  for (const byte of bytes) {
    sum ^= byte
    for (let bit = 0; bit < 8; bit++) sum = (sum >>> 1) ^ (sum & 1 ? 0xedb88320 : 0)
  }
  return ~sum >>> 0
}

const newPart = (kindAndContent: Uint8Array): Uint8Array<ArrayBuffer> => {
  const part = joined(new Uint8Array(4), kindAndContent, new Uint8Array(TAIL))
  const view = new DataView(part.buffer)
  view.setUint32(0, kindAndContent.length - 4)
  view.setUint32(part.length - TAIL, checksum(kindAndContent))
  return part
}

export interface PngChanges {
  /** Overwrites what it wants in a part of the file, or in what comes after the picture. Says whether it did. */
  overwrite(part: Uint8Array): boolean
  /** Gives back the same bytes if a text should stay as it is, and null if it should go. Throws if it can't tell. */
  text(keyword: string, text: Uint8Array<ArrayBuffer>): Uint8Array | null
}

export const isPng = (bytes: Uint8Array): boolean => asText(bytes.subarray(1, 4)) === 'PNG'

/** Passes everything but the pixels through `changes`, which can change `png` itself. `parts` is null if all
 *  of it stays. `unread` says that there's something that couldn't be read, which stays too. */
export const changePng = async (png: Uint8Array<ArrayBuffer>, {overwrite, text}: PngChanges): Promise<{parts: BlobPart[] | null; unread: boolean}> => {
  const view = new DataView(png.buffer, png.byteOffset, png.length)
  const parts: BlobPart[] = []
  let [done, at, changed, unread, left] = [0, SIGNATURE, false, false, MOST_UNPACKED]
  for (;;) {
    const end = at + HEAD + TAIL <= png.length ? at + HEAD + view.getUint32(at) + TAIL : Infinity
    const kind = asText(png.subarray(at + 4, at + HEAD))
    if (end > png.length || kind === 'IEND') {
      unread ||= kind !== 'IEND'
      changed = overwrite(png.subarray(at)) || changed
      break
    }
    // EXIF is known by the letters before it.
    if (!PIXELS.includes(kind) && overwrite(png.subarray(kind === 'eXIf' ? at : at + HEAD, end - TAIL))) {
      view.setUint32(end - TAIL, checksum(png.subarray(at + 4, end - TAIL)))
      changed = true
    }
    if (TEXTS.includes(kind)) {
      try {
        const part = png.subarray(at + HEAD, end - TAIL)
        const {keyword, start, packed} = layout(kind, part)
        const before = packed ? await through(part.slice(start), new DecompressionStream('deflate'), left) : part.slice(start)
        if (packed) left -= before.length
        const after = text(keyword, before)
        if (after !== before) {
          parts.push(png.subarray(done, at))
          if (after) parts.push(newPart(joined(png.subarray(at + 4, at + HEAD + start), packed ? await through(after.slice(), new CompressionStream('deflate')) : after)))
          done = end
          changed = true
        }
      } catch {
        unread = true
      }
    }
    at = end
  }
  return {parts: changed ? [...parts, png.subarray(done)] : null, unread}
}
