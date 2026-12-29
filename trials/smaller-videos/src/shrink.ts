import {ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, type InputAudioTrack, type InputVideoTrack, Mp4OutputFormat, Output, Quality} from 'mediabunny'
import {planFor, type Plan, type Step} from './plan'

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

/** `onProgress` gets a number from 0 to 1. */
export const shrink = async (file: Blob, step: Step, onProgress: (done: number) => void): Promise<Shrunk> => {
  if (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined') throw new Error('This browser can’t make videos smaller: it has no WebCodecs.')
  const opened = await open(file)
  try {
    const {video, sound, seconds} = await describeOpened(file, opened)
    const soundCopied = !!sound && isAac(sound.codec)
    const plan = planFor({...video, seconds, soundBitsPerSecond: !sound ? 0 : soundCopied ? sound.bitsPerSecond : SOUND_BITS}, step)
    const target = new BufferTarget()
    const conversion = await Conversion.init({
      input: opened.input,
      output: new Output({format: new Mp4OutputFormat({fastStart: false}), target}),
      tracks: 'primary',
      tags: {}, // or the place would come along
      showWarnings: false,
      video: {
        codec: 'avc', width: plan.width, height: plan.height, fit: 'fill', forceTranscode: true, allowTransformationMetadata: false,
        quality: new Quality({bitrate: plan.bitsPerSecond}), ...plan.picturesPerSecond && {frameRate: plan.picturesPerSecond},
      },
      audio: {codec: 'aac', ...!soundCopied && {quality: new Quality({bitrate: SOUND_BITS})}},
    })
    for (const {track, reason} of conversion.discardedTracks) {
      if (track === opened.video || track === opened.sound)
        throw new Error(`${WHY[reason] ?? reason}: ${track === opened.video ? `pictures in ${video.codec}` : `sound in ${sound?.codec}`}.`)
    }
    conversion.onProgress = onProgress
    await conversion.execute()
    return {blob: new Blob([target.buffer!], {type: 'video/mp4'}), plan, soundCopied}
  } finally {
    opened.input.dispose()
  }
}

/** Whether the browser has a chip for it, as far as it says. */
export const inHardware = async (codec: string, {width, height, bitsPerSecond}: Plan): Promise<boolean | null> => {
  try {
    return !!(await VideoEncoder.isConfigSupported({codec, width, height, bitrate: bitsPerSecond, hardwareAcceleration: 'prefer-hardware'})).supported
  } catch {
    return null
  }
}
