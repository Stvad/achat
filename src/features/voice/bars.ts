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

/** `1:05`, or `1:01:05` from an hour. */
export const formatDuration = (seconds: number): string => {
  const whole = Math.max(0, Math.round(seconds))
  const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60]
  return [...(h ? [h, String(m).padStart(2, '0')] : [m]), String(s).padStart(2, '0')].join(':')
}
