// PNG has parts with text, which can be compressed, so what they say can't be overwritten in place. Its
// parts don't point at each other, so one can get longer, shorter or go.

const SIGNATURE = 8
/** Its length and its kind stand before what's in a part, and a checksum after it. */
const [HEAD, TAIL] = [8, 4]
const TEXTS = ['tEXt', 'zTXt', 'iTXt']
/** More than any camera or editor writes. A small file can unpack to more than a phone has memory. */
const MOST_UNPACKED = 4_000_000

const asText = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes)

const through = async (bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> => {
  const parts: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader()
  for (;;) {
    const {done, value} = await reader.read()
    if (done) return new Uint8Array(await new Blob(parts).arrayBuffer())
    size += value.length
    if (size > MOST_UNPACKED) {
      void reader.cancel().catch(() => {})
      throw new Error('That is too much text.')
    }
    parts.push(value)
  }
}

/** Where the text begins, and whether it's compressed. */
const layout = (kind: string, part: Uint8Array): {keyword: string; start: number; packed: boolean} => {
  const text = asText(part)
  const endOf = (from: number) => {
    const end = text.indexOf('\0', from)
    if (end < 0) throw new Error('That is no text.')
    return end
  }
  const keywordEnd = endOf(0)
  const keyword = text.slice(0, keywordEnd)
  if (kind === 'tEXt') return {keyword, start: keywordEnd + 1, packed: false}
  if (kind === 'zTXt') return {keyword, start: keywordEnd + 2, packed: true}
  // Its language and the keyword in that language come before the text.
  return {keyword, start: endOf(endOf(keywordEnd + 3) + 1) + 1, packed: part[keywordEnd + 1] === 1}
}

const joined = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const all = new Uint8Array(parts.reduce((sum, {length}) => sum + length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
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

/** Gives back the same bytes if a text should stay as it is, and null if it should go. Throws if it can't tell. */
export type ChangeText = (keyword: string, text: Uint8Array<ArrayBuffer>) => Uint8Array | null

export const isPng = (bytes: Uint8Array): boolean => asText(bytes.subarray(1, 4)) === 'PNG'

/** Passes every text of a PNG through `change`. `parts` is null if all of them stay. `unread` says that
 *  there's something that couldn't be read, which stays too. */
export const changeTexts = async (png: Uint8Array<ArrayBuffer>, change: ChangeText): Promise<{parts: BlobPart[] | null; unread: boolean}> => {
  const view = new DataView(png.buffer, png.byteOffset, png.length)
  const parts: BlobPart[] = []
  let [done, at, unread] = [0, SIGNATURE, false]
  for (;;) {
    const end = at + HEAD + TAIL <= png.length ? at + HEAD + view.getUint32(at) + TAIL : Infinity
    if (end > png.length) {
      unread = true
      break
    }
    const kind = asText(png.subarray(at + 4, at + HEAD))
    if (kind === 'IEND') break
    if (TEXTS.includes(kind)) {
      try {
        const part = png.subarray(at + HEAD, end - TAIL)
        const {keyword, start, packed} = layout(kind, part)
        const before = packed ? await through(part.slice(start), new DecompressionStream('deflate')) : part.slice(start)
        const after = change(keyword, before)
        if (after !== before) {
          parts.push(png.subarray(done, at))
          if (after) parts.push(newPart(joined(png.subarray(at + 4, at + HEAD + start), packed ? await through(after.slice(), new CompressionStream('deflate')) : after)))
          done = end
        }
      } catch {
        unread = true
      }
    }
    at = end
  }
  return {parts: done ? [...parts, png.subarray(done)] : null, unread}
}
