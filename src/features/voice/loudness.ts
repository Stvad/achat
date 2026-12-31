/** 0 to 1. Speech rarely fills more than a quarter of what's possible. */
const levelOf = (squares: number, count: number) => count ? Math.min(1, 4 * Math.sqrt(squares / count)) : 0
const squaresOf = (samples: Float32Array) => samples.reduce((sum, value) => sum + value * value, 0)

export interface Meter {
  /** How loud it is now, 0 to 1. */
  level(): number
  stop(): void
}

/** Not in TypeScript's own types yet. Chrome has it, also on Android. Safari has it only in workers, and not for sound. */
type TrackProcessor = new (from: {track: MediaStreamTrack}) => {readable: ReadableStream<AudioData>}
const trackProcessor = () => (globalThis as {MediaStreamTrackProcessor?: TrackProcessor}).MediaStreamTrackProcessor

/** Reads what the recorder gets too. */
const meterOfTrack = (track: MediaStreamTrack, Processor: TrackProcessor): Meter => {
  const reader = new Processor({track}).readable.getReader()
  let [squares, count] = [0, 0]
  const read = async () => {
    for (;;) {
      const {value: sound, done} = await reader.read()
      if (done) return
      try {
        const samples = new Float32Array(sound.numberOfFrames)
        sound.copyTo(samples, {planeIndex: 0, format: 'f32-planar'})
        squares += squaresOf(samples)
        count += samples.length
      } finally {
        sound.close()
      }
    }
  }
  const cancel = () => void reader.cancel().catch(() => {})
  read().catch(error => {
    console.warn('The loudness can’t be measured while recording', error)
    cancel()
  })
  return {
    level: () => {
      const level = levelOf(squares, count);
      [squares, count] = [0, 0]
      return level
    },
    stop: cancel,
  }
}

/** Its clock is that of the speaker. While that doesn't run, this hears nothing, although the recorder does. */
const meterOfContext = (stream: MediaStream): Meter => {
  const context = new AudioContext()
  const resume = () => context.resume().catch(() => {}) // closed before it got going
  void resume()
  const analyser = context.createAnalyser()
  context.createMediaStreamSource(stream).connect(analyser)
  const samples = new Float32Array(analyser.fftSize)
  return {
    level: () => {
      if (context.state !== 'running') void resume()
      analyser.getFloatTimeDomainData(samples)
      return levelOf(squaresOf(samples), samples.length)
    },
    stop: () => void context.close(),
  }
}

export const createMeter = (stream: MediaStream): Meter => {
  const Processor = trackProcessor()
  return Processor ? meterOfTrack(stream.getAudioTracks()[0], Processor) : meterOfContext(stream)
}

const MEASURE_MS = 3000
/** Five minutes. All of the sound is unpacked for this, 12 MB a minute. */
const MOST_LEVELS = 3000

const measure = async (recorded: ArrayBuffer, count: number): Promise<number[]> => {
  // A copy, because decoding takes the buffer away.
  const sound = (await new OfflineAudioContext(1, 1, 8000).decodeAudioData(recorded.slice(0))).getChannelData(0)
  return Array.from({length: count}, (_, i) => {
    const part = sound.subarray(Math.floor(i * sound.length / count), Math.floor((i + 1) * sound.length / count))
    return levelOf(squaresOf(part), part.length)
  })
}

/** If nothing at all was heard while recording, it's measured again from what was recorded. Never fails, and never takes long. */
export const orMeasured = async (levels: readonly number[], recorded: ArrayBuffer): Promise<readonly number[]> => {
  if (!recorded.byteLength || !levels.length || levels.length > MOST_LEVELS || levels.some(level => level > 0)) return levels
  let timer: ReturnType<typeof setTimeout> | undefined
  const tooLong = new Promise<readonly number[]>(resolve => { timer = setTimeout(() => resolve(levels), MEASURE_MS) })
  const measured = measure(recorded, levels.length).catch(error => {
    console.warn('A recording stays without its wave', error)
    return levels
  })
  return Promise.race([measured, tooLong]).finally(() => clearTimeout(timer))
}
