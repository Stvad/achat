import {inTime} from '../extensions/inTime'

/** Unpacked silence isn't quite 0, and a wave is drawn as high as its loudest part. */
const SILENT = 1e-4
/** 0 to 1. Speech rarely fills more than a quarter of what's possible. */
const levelOf = (squares: number, count: number) => {
  const level = count ? Math.min(1, 4 * Math.sqrt(squares / count)) : 0
  return level < SILENT ? 0 : level
}
const squaresOf = (samples: Float32Array) => samples.reduce((sum, value) => sum + value * value, 0)

export interface Meter {
  /** How loud it is now, 0 to 1. */
  level(): number
  stop(): void
}

/** Not in TypeScript's own types yet. Chrome has it, also on Android. Safari has it only in workers, and not for sound. */
type TrackProcessor = new (from: {track: MediaStreamTrack}) => {readable: ReadableStream<AudioData>}
const trackProcessor = () => (globalThis as {MediaStreamTrackProcessor?: TrackProcessor}).MediaStreamTrackProcessor

/** While the page is busy, it's asked before the sound that waits has been read. */
const MOST_MISSED = 2
/** Reads what the recorder gets too. */
const meterOfTrack = (track: MediaStreamTrack, Processor: TrackProcessor): Meter => {
  const reader = new Processor({track}).readable.getReader()
  let [squares, count, last, missed] = [0, 0, 0, 0]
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
      if (!count && missed++ < MOST_MISSED) return last
      last = levelOf(squares, count);
      [squares, count, missed] = [0, 0, count ? 0 : missed]
      return last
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

/** Never fails: a recording without its wave is better than none. */
export const createMeter = (stream: MediaStream): Meter => {
  const Processor = trackProcessor()
  for (const create of [Processor && (() => meterOfTrack(stream.getAudioTracks()[0], Processor)), () => meterOfContext(stream)]) {
    try {
      if (create) return create()
    } catch (error) {
      console.warn('One way to measure the loudness doesn’t work here', error)
    }
  }
  return {level: () => 0, stop: () => {}}
}

const MEASURE_MS = 3000
/** About five minutes. All of the sound is unpacked for this, 12 MB a minute. The number of levels
 *  wouldn't do as the limit, because timers slow down in the background. */
const MOST_BYTES = 1_200_000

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
  if (recorded.byteLength > MOST_BYTES || levels.some(level => level > 0)) return levels
  return inTime(measure(recorded, levels.length), MEASURE_MS).catch(error => {
    console.warn('A recording stays without its wave', error)
    return levels
  })
}
