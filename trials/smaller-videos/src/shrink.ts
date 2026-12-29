import {ALL_FORMATS, BlobSource, BufferTarget, Conversion, type ConversionOptions, Input, type InputAudioTrack, type InputVideoTrack, Mp4OutputFormat, Output, Quality} from 'mediabunny'
import {planFor, type Plan, type Step} from './plan'
import {quickPictures} from './quick'

/** What's in a video, as the browser hands it over: phones may have changed it already. */
export interface Described {
  bytes: number
  seconds: number
  container: string
  video: {
    codec: string
    width: number
    height: number
    turned: number
    pictures: number
    picturesPerSecond: number
    bitsPerSecond: number
    /** Such as `hlg` or `pq`. Null without HDR. */
    hdr: string | null
  }
  sound: {codec: string, channels: number, bitsPerSecond: number} | null
}

const open = async (file: Blob) => {
  const input = new Input({source: new BlobSource(file), formats: ALL_FORMATS})
  const video = await input.getPrimaryVideoTrack()
  if (!video) throw new Error('There is no video in this file.')
  return {input, video, sound: await input.getPrimaryAudioTrack()}
}

const describeVideo = async (track: InputVideoTrack): Promise<Described['video']> => {
  const [{packetCount, averagePacketRate, averageBitrate}, colours] = await Promise.all([track.computePacketStats(), track.getColorSpace()])
  return {
    codec: await track.getCodecParameterString() ?? await track.getCodec() ?? 'unknown',
    width: await track.getDisplayWidth(),
    height: await track.getDisplayHeight(),
    turned: await track.getRotation(),
    pictures: packetCount,
    picturesPerSecond: averagePacketRate,
    bitsPerSecond: averageBitrate,
    hdr: await track.hasHighDynamicRange() ? String(colours.transfer ?? 'yes') : null,
  }
}

const describeSound = async (track: InputAudioTrack): Promise<NonNullable<Described['sound']>> => ({
  codec: await track.getCodecParameterString() ?? await track.getCodec() ?? 'unknown',
  channels: await track.getNumberOfChannels(),
  bitsPerSecond: (await track.computePacketStats(500)).averageBitrate,
})

const describeOpened = async (file: Blob, {input, video, sound}: Awaited<ReturnType<typeof open>>): Promise<Described> => ({
  bytes: file.size,
  seconds: await input.computeDuration([video, ...sound ? [sound] : []]),
  container: (await input.getFormat()).name,
  video: await describeVideo(video),
  sound: sound && await describeSound(sound),
})

export const describe = async (file: Blob): Promise<Described> => {
  const opened = await open(file)
  try {
    return await describeOpened(file, opened)
  } finally {
    opened.input.dispose()
  }
}

const WHY: Record<string, string> = {
  undecodable_source_codec: 'This browser can’t read that format',
  no_encodable_target_codec: 'This browser can’t write the format needed',
  unknown_source_codec: 'The format is unknown',
}
/** What sound becomes if it can't stay as it is. */
const SOUND_BITS = 128_000
const isAac = (codec: string) => codec.startsWith('mp4a.40')

export interface Shrunk {
  blob: Blob
  plan: Plan
  /** Phones write AAC, which can stay: only then does it need nothing of the browser. */
  soundCopied: boolean
}
type OnProgress = (done: number) => void

/** Who scales the pictures: the library, on a canvas and in steps, or the encoder, which is far faster in Safari. */
export type Way = 'library' | 'encoder'

const refuse = (conversion: Conversion, codecOf: (track: unknown) => string | undefined) => {
  for (const {track, reason} of conversion.discardedTracks) {
    const codec = codecOf(track)
    if (codec && reason !== 'discarded_by_user') throw new Error(`${WHY[reason] ?? reason}: ${codec}.`)
  }
}

export const shrink = async (file: Blob, step: Step, way: Way, onProgress: OnProgress): Promise<Shrunk> => {
  if (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined') throw new Error('This browser can’t make videos smaller: it has no WebCodecs.')
  const opened = await open(file)
  try {
    const {video, sound, seconds} = await describeOpened(file, opened)
    const soundCopied = !!sound && isAac(sound.codec)
    const plan = planFor({...video, seconds, soundBitsPerSecond: !sound ? 0 : soundCopied ? sound.bitsPerSecond : SOUND_BITS}, step)
    const target = new BufferTarget()
    const output = new Output({format: new Mp4OutputFormat({fastStart: false}), target})
    const codecOf = (track: unknown) => (track === opened.video ? `pictures in ${video.codec}` : track === opened.sound && sound ? `sound in ${sound.codec}` : undefined)
    const both: ConversionOptions = {
      input: opened.input, output, tracks: 'primary', showWarnings: false,
      audio: {codec: 'aac', ...!soundCopied && {quality: new Quality({bitrate: SOUND_BITS})}},
    }
    if (way === 'library') {
      const conversion = await Conversion.init({
        ...both,
        tags: {}, // or the place would come along
        video: {
          codec: 'avc', width: plan.width, height: plan.height, fit: 'fill', forceTranscode: true, allowTransformationMetadata: false,
          quality: new Quality({bitrate: plan.bitsPerSecond}), ...plan.picturesPerSecond && {frameRate: plan.picturesPerSecond},
        },
      })
      refuse(conversion, codecOf)
      conversion.onProgress = onProgress
      await conversion.execute()
    } else {
      if (!await opened.video.canDecode()) throw new Error(`${WHY.undecodable_source_codec}: ${codecOf(opened.video)}.`)
      const pictures = await quickPictures(opened.video, output, plan, !!video.hdr, seconds, onProgress)
      const conversion = opened.sound && await Conversion.init({...both, composable: true, video: {discard: true}, trim: {start: 0}}) // or late sound would come early
      if (conversion) refuse(conversion, codecOf)
      await output.start()
      await Promise.all([pictures(), conversion?.execute()])
      await output.finalize()
    }
    return {blob: new Blob([target.buffer!], {type: 'video/mp4'}), plan, soundCopied}
  } finally {
    opened.input.dispose()
  }
}

/** Whether the browser has a chip for it, as far as it says. */
export const inHardware = async (codec: string, plan: Plan, turned: number): Promise<boolean | null> => {
  const [width, height] = turned % 180 ? [plan.height, plan.width] : [plan.width, plan.height]
  try {
    return !!(await VideoEncoder.isConfigSupported({codec, width, height, bitrate: plan.bitsPerSecond, hardwareAcceleration: 'prefer-hardware'})).supported
  } catch {
    return null
  }
}
