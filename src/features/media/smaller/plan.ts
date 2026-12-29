/** What people choose from. */
export type VideoSize = '1080' | '720' | 'original'
/** For whoever has never chosen one in Settings. */
export const DEFAULT_SIZE: VideoSize = '720'

interface Step {
  /** Of the shorter side, in pixels. */
  short: number
  bitsPerSecond: number
  /** With fewer than this, the next smaller step looks better. Reasoned, not tried with people's videos. */
  fewest: number
}
/** 720 is about what WhatsApp calls HD. The last is only for videos that are too long for the others. */
const STEPS: readonly Step[] = [
  {short: 1080, bitsPerSecond: 5_000_000, fewest: 2_000_000},
  {short: 720, bitsPerSecond: 2_500_000, fewest: 1_000_000},
  {short: 480, bitsPerSecond: 1_000_000, fewest: 300_000},
]
/** Half the picture needs more than half the bits to look the same. */
const forArea = (bits: number, share: number) => bits * Math.min(1, share) ** 0.75
/** An encoder doesn't hit the number of bits it's asked for exactly, and the file needs some for itself. */
const SPARE = 0.92
/** From here on, some pictures are left out. A little above 30, because phones aren't exact. */
const MANY_PICTURES = 33
const PICTURES = 30
/** Losing quality for less than this isn't worth it. */
const WORTH_IT = 0.8

/** What's known of a video before anything is done with it. */
export interface Source {
  /** As it's shown, so after turning it. */
  width: number
  height: number
  picturesPerSecond: number
  seconds: number
  /** In bytes, of the whole file. */
  size: number
  /** What its sound will need. */
  soundBitsPerSecond: number
}
export interface Looked extends Source {
  /** It says where it was taken. If not, it still may in a way that wasn't looked for. */
  saysPlace: boolean
}

export interface Plan {
  width: number
  height: number
  /** Null if all pictures stay, with the pauses between them as they are. */
  picturesPerSecond: number | null
  bitsPerSecond: number
  /** About how large the file gets, in bytes. */
  size: number
}

/** Sides of H.264 have to be even. */
const even = (n: number) => Math.max(2, 2 * Math.round(n / 2))

/** `null` if it goes as it is: somebody wants that, or it wouldn't get much smaller. `too long` if no size would fit under `limit`,
 *  the most bytes that the server takes. Never larger, more pictures or more bits than there are. */
export const planFor = (source: Source, wanted: VideoSize, limit: number | null): Plan | 'too long' | null => {
  if (wanted === 'original') return null
  const {width, height, seconds, size, soundBitsPerSecond} = source
  const short = Math.min(width, height)
  const most = limit === null ? Infinity : limit * 8 * SPARE / seconds - soundBitsPerSecond
  const own = Math.max(size * 8 / seconds - soundBitsPerSecond, 1)
  for (const step of STEPS.filter(step => step.short <= Number(wanted))) {
    const scale = Math.min(1, step.short / short)
    const share = width * height * scale ** 2 / (step.short ** 2 * 16 / 9)
    if (most < forArea(step.fewest, share)) continue
    const bitsPerSecond = Math.round(Math.min(forArea(step.bitsPerSecond, share), own, most))
    const expected = Math.round((bitsPerSecond + soundBitsPerSecond) * seconds / 8)
    if (fits(size, limit) && !isWorthIt(expected, size)) return null
    return {width: even(width * scale), height: even(height * scale), picturesPerSecond: source.picturesPerSecond > MANY_PICTURES ? PICTURES : null, bitsPerSecond, size: expected}
  }
  return fits(size, limit) ? null : 'too long'
}

export const fits = (size: number, limit: number | null): boolean => limit === null || size <= limit
export const isWorthIt = (smaller: number, size: number): boolean => smaller <= size * WORTH_IT

/** Whether to keep each picture so that at most `perSecond` are left. Their times stay as they are. */
export const thinner = (perSecond: number | null) => {
  let last = -Infinity
  return (at: number): boolean => {
    if (perSecond === null) return true
    const slot = Math.floor(at * perSecond + 0.01) // times aren't exact
    if (slot <= last) return false
    last = slot
    return true
  }
}
