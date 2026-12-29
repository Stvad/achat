/** What a video becomes. */
export interface Step {
  id: string
  name: string
  /** Of the shorter side, in pixels. */
  short: number
  bitsPerSecond: number
}

export const STEPS: Step[] = [
  {id: '720-low', name: '720p, small', short: 720, bitsPerSecond: 2_500_000},
  {id: '720-high', name: '720p, better', short: 720, bitsPerSecond: 4_000_000},
  {id: '1080-low', name: '1080p, small', short: 1080, bitsPerSecond: 5_000_000},
  {id: '1080-high', name: '1080p, better', short: 1080, bitsPerSecond: 8_000_000},
]

/** What the server takes. */
export const LIMIT = 100 * 2 ** 20
/** An encoder doesn't hit the number of bits it's asked for exactly, and the file needs some for itself. */
const SPARE = 0.92
/** From here on, some pictures are left out. A little above 30, because phones aren't exact. */
const MANY_PICTURES = 33
const PICTURES = 30

export interface Source {
  width: number
  height: number
  picturesPerSecond: number
  seconds: number
  bitsPerSecond: number
  soundBitsPerSecond: number
}

export interface Plan {
  width: number
  height: number
  /** Null if all pictures stay, with the pauses between them as they are. */
  picturesPerSecond: number | null
  bitsPerSecond: number
}

const even = (n: number) => Math.max(2, 2 * Math.round(n / 2))

/** Never larger, more pictures or more bits than there are, and as few bits as it takes to stay under the limit. */
export const planFor = (source: Source, step: Step): Plan => {
  const scale = Math.min(1, step.short / Math.min(source.width, source.height))
  const room = LIMIT * 8 * SPARE / source.seconds - source.soundBitsPerSecond
  return {
    width: even(source.width * scale),
    height: even(source.height * scale),
    picturesPerSecond: source.picturesPerSecond > MANY_PICTURES ? PICTURES : null,
    bitsPerSecond: Math.max(100_000, Math.round(Math.min(step.bitsPerSecond, source.bitsPerSecond, room))),
  }
}
