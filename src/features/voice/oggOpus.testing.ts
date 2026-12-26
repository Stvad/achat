/** Reads Ogg pages back, as RFC 3533 has them. */
export const readPages = (ogg: Uint8Array<ArrayBuffer>) => {
  const pages = []
  for (let at = 0; at < ogg.length;) {
    const view = new DataView(ogg.buffer, at)
    if (String.fromCharCode(...ogg.subarray(at, at + 4)) !== 'OggS') throw new Error(`No page starts at ${at}`)
    const sizes = [...ogg.subarray(at + 27, at + 27 + view.getUint8(26))]
    let start = at + 27 + sizes.length
    const packets: Uint8Array[] = []
    let length = 0
    for (const size of sizes) {
      length += size
      if (size === 255) continue
      packets.push(ogg.subarray(start, start + length))
      start += length
      length = 0
    }
    pages.push({flags: view.getUint8(5), samples: Number(view.getBigUint64(6, true)), index: view.getUint32(18, true), crc: view.getUint32(22, true), packets, bytes: ogg.slice(at, start)})
    at = start
  }
  return pages
}

/** What a WebM starts with that has only what's needed here, the codec's data. */
export const webmHead = [0x63, 0xa2, 0x81, 7]
/** One packet of sound in it. */
export const webmBlock = (packet: ArrayLike<number>): number[] => {
  const size = packet.length + 4
  return [0xa3, 0x10 | (size >> 24), (size >> 16) & 255, (size >> 8) & 255, size & 255, 0x81, 0, 0, 0, ...Array.from(packet)]
}
export const webm = (...packets: ArrayLike<number>[]) => Uint8Array.from([...webmHead, ...packets.flatMap(webmBlock)])

/** What RFC 3533 wants in a page, one bit at a time. */
export const checksum = (page: Uint8Array): number => {
  let value = 0
  page.forEach((byte, i) => {
    value ^= (i >= 22 && i < 26 ? 0 : byte) << 24 // the checksum itself counts as zeros
    for (let bit = 0; bit < 8; bit++) value = value & 0x80000000 ? (value << 1) ^ 0x04c11db7 : value << 1
  })
  return value >>> 0
}
