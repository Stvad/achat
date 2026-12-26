/** Moves Opus sound from the WebM that browsers record into the Ogg that Matrix apps expect. Element
 *  on the iPhone plays nothing else. The sound itself is copied as it is. */
export const webmToOgg = (webm: Uint8Array): {ogg: Uint8Array<ArrayBuffer>; durationMs: number} => {
  const {head, packets} = readWebm(webm)
  if (!head || !packets.length) throw new Error('Nothing was recorded.')
  return writeOgg(head, packets)
}

const ID = {segment: 0x18538067, cluster: 0x1f43b675, tracks: 0x1654ae6b, track: 0xae, codecPrivate: 0x63a2, blockGroup: 0xa0, block: 0xa1, simpleBlock: 0xa3}
/** Elements to look inside. Reading on where their content starts, whatever their size, also
 *  covers live recordings, which leave the size open. */
const CONTAINERS = new Set([ID.segment, ID.cluster, ID.tracks, ID.track, ID.blockGroup])
/** Before the sound, a block has its track (1 byte here), time (2) and flags (1). */
const BLOCK_HEADER = 4
const LACING = 0b110

const readWebm = (bytes: Uint8Array) => {
  let at = 0
  /** A number whose first byte says how long it is. Ids keep that marker, sizes don't. */
  const number = (keepMarker: boolean) => {
    const length = Math.clz32(bytes[at]) - 23
    let value = keepMarker ? bytes[at] : bytes[at] & (0xff >> length)
    for (let i = 1; i < length; i++) value = value * 256 + bytes[at + i]
    at += length
    return value
  }
  let head: Uint8Array | null = null
  const packets: Uint8Array[] = []
  while (at < bytes.length) {
    const id = number(true)
    const size = number(false)
    if (CONTAINERS.has(id)) continue
    // Cut off in the middle, or not WebM.
    if (!(at + size <= bytes.length)) break
    const content = bytes.subarray(at, at + size)
    at += size
    if (id === ID.codecPrivate) head = content
    if (id !== ID.simpleBlock && id !== ID.block) continue
    if (content[BLOCK_HEADER - 1] & LACING) throw new Error('This browser records in a way achat doesn’t know.')
    if (content.length > BLOCK_HEADER) packets.push(content.subarray(BLOCK_HEADER))
  }
  return {head, packets}
}

const RATE = 48_000
/** How long an Opus packet lasts, from its first byte (RFC 6716, 3.1). */
const samplesIn = (packet: Uint8Array): number => {
  const config = packet[0] >> 3
  const ms = config < 12 ? [10, 20, 40, 60][config & 3] : config < 16 ? [10, 20][config & 1] : [2.5, 5, 10, 20][config & 3]
  const code = packet[0] & 3
  const frames = code === 0 ? 1 : code === 3 ? (packet[1] ?? 0) & 0x3f : 2
  return ms * frames * (RATE / 1000)
}

const CRC = Uint32Array.from({length: 256}, (_, i) => {
  let value = i << 24
  for (let bit = 0; bit < 8; bit++) value = value & 0x80000000 ? (value << 1) ^ 0x04c11db7 : value << 1
  return value
})
const FIRST = 2
const LAST = 4
const MAX_SEGMENTS = 255
const SEGMENT = 255

const segmentsFor = (packet: Uint8Array) => Math.floor(packet.length / SEGMENT) + 1

/** RFC 3533. */
const page = (packets: readonly Uint8Array[], {flags, samples, index}: {flags: number; samples: number; index: number}): Uint8Array => {
  const sizes = packets.flatMap(packet => [...Array<number>(segmentsFor(packet) - 1).fill(SEGMENT), packet.length % SEGMENT])
  const headerSize = 27 + sizes.length
  const bytes = new Uint8Array(headerSize + packets.reduce((sum, {length}) => sum + length, 0))
  const view = new DataView(bytes.buffer)
  bytes.set(new TextEncoder().encode('OggS'))
  bytes[5] = flags
  view.setBigUint64(6, BigInt(samples), true)
  view.setUint32(14, 1, true) // which stream; there's only one
  view.setUint32(18, index, true)
  bytes[26] = sizes.length
  bytes.set(sizes, 27)
  let at = headerSize
  for (const packet of packets) {
    bytes.set(packet, at)
    at += packet.length
  }
  let crc = 0
  for (const byte of bytes) crc = (crc << 8) ^ CRC[(crc >>> 24) ^ byte]
  view.setUint32(22, crc >>> 0, true)
  return bytes
}

/** RFC 7845: a header, a page for comments, then the sound. */
const writeOgg = (head: Uint8Array, packets: readonly Uint8Array[]) => {
  const vendor = new TextEncoder().encode('achat')
  const tags = new Uint8Array(8 + 4 + vendor.length + 4)
  tags.set(new TextEncoder().encode('OpusTags'))
  tags[8] = vendor.length
  tags.set(vendor, 12)
  const pages = [page([head], {flags: FIRST, samples: 0, index: 0}), page([tags], {flags: 0, samples: 0, index: 1})]
  let samples = 0
  let waiting: Uint8Array[] = []
  let segments = 0
  const flush = (flags: number) => {
    pages.push(page(waiting, {flags, samples, index: pages.length}))
    waiting = []
    segments = 0
  }
  let sinceFlush = 0
  for (const packet of packets) {
    // A page a second, so that players can seek.
    if (segments + segmentsFor(packet) > MAX_SEGMENTS || sinceFlush >= RATE) {
      flush(0)
      sinceFlush = 0
    }
    waiting.push(packet)
    segments += segmentsFor(packet)
    samples += samplesIn(packet)
    sinceFlush += samplesIn(packet)
  }
  flush(LAST)
  const ogg = new Uint8Array(pages.reduce((sum, {length}) => sum + length, 0))
  let at = 0
  for (const bytes of pages) {
    ogg.set(bytes, at)
    at += bytes.length
  }
  return {ogg, durationMs: samples / (RATE / 1000)}
}
