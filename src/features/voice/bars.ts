export const BARS = 44

/** Any number of loudness values as a fixed number of bars, the loudest one full height. */
export const toBars = (levels: readonly number[], count = BARS): number[] => {
  const bars = Array.from({length: count}, (_, i) => {
    const from = Math.floor((i * levels.length) / count)
    return Math.max(0, ...levels.slice(from, Math.max(from + 1, Math.floor(((i + 1) * levels.length) / count))))
  })
  const loudest = Math.max(...bars)
  return loudest > 0 ? bars.map(bar => bar / loudest) : bars
}

export const BAR_WIDTH = 4
export const BARS_HEIGHT = 28

/** For a line of 2 pixels with round ends, which add to the length. `shortest` is that of silence. */
export const barsPath = (bars: readonly number[], shortest: number) => bars.map((bar, i) => {
  const length = Math.max(shortest, bar * (BARS_HEIGHT - 2))
  return `M${i * BAR_WIDTH + 2} ${(BARS_HEIGHT - length) / 2}v${length}`
}).join('')
