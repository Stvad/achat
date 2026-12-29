// Runs in a worker of its own, which can be ended when it's stuck.
import {BlobSource, BufferTarget, Conversion, Input, type InputAudioTrack, type InputVideoTrack, MP4, Mp4OutputFormat, Output, QTFF, Quality} from 'mediabunny'
import {smallerPictures} from './pictures'
import type {Looked, Plan, Source} from './plan'
import {soon} from './safari'

/** What sound becomes if it can't stay as it is. */
const SOUND_BITS = 128_000
/** Enough to know how much there is in each second. */
const PACKETS = 1000
const isAac = async (track: InputAudioTrack) => await track.getCodec() === 'aac'

interface Opened {
  input: Input
  video: InputVideoTrack
  sound: InputAudioTrack | null
}
export const open = async <Result>(file: Blob, act: (opened: Opened) => Promise<Result>): Promise<Result> => {
  const input = new Input({source: new BlobSource(file), formats: [MP4, QTFF]})
  try {
    const video = await input.getPrimaryVideoTrack()
    if (!video) throw new Error('There is no video in this file.')
    return await act({input, video, sound: await input.getPrimaryAudioTrack()})
  } finally {
    input.dispose()
  }
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
/** Where it was taken, in the way that both kinds of phones read (`©xyz`). What else they write, such as their model, isn't for everyone. */
const placeIn = async (input: Input): Promise<string | null> => {
  const {raw = {}} = await input.getMetadataTags()
  return [raw['©xyz'], raw['com.apple.quicktime.location.ISO6709']].find(isText) ?? null
}

/** Rejects if this browser can't read it. */
export const look = (file: Blob): Promise<Looked> => open(file, async ({input, video, sound}) => {
  if (!await soon(video.canDecode())) throw new Error('This browser can’t read its pictures.')
  if (sound && !await isAac(sound) && !(await sound.canDecode() && typeof AudioEncoder !== 'undefined')) throw new Error('This browser can’t change its sound.')
  return {
    width: await video.getDisplayWidth(), height: await video.getDisplayHeight(),
    picturesPerSecond: (await video.computePacketStats(PACKETS)).averagePacketRate,
    seconds: await input.computeDuration([video, ...sound ? [sound] : []]), size: file.size,
    soundBitsPerSecond: !sound ? 0 : await isAac(sound) ? (await sound.computePacketStats(PACKETS)).averageBitrate : SOUND_BITS,
    saysPlace: await placeIn(input) !== null,
  }
})

/** What was measured can differ by the length of the last picture or piece of sound. */
const MOST_OFF_SECONDS = 0.5
/** So that nothing broken goes out: a browser can stop in the middle without a word. */
export const checkWhole = (video: Blob, original: Pick<Opened, 'video' | 'sound'>): Promise<void> => open(video, async made => {
  for (const kind of ['video', 'sound'] as const) {
    const [before, after] = [await original[kind]?.computeDuration(), await made[kind]?.computeDuration()]
    if (before !== undefined && (after === undefined || Math.abs(after - before) > MOST_OFF_SECONDS)) throw new Error(`The ${kind} is ${after ?? 'not there'} instead of ${before} seconds long.`)
  }
})

/** The smaller video, as MP4. It says where it was taken if `file` does. */
export const shrink = (file: Blob, {plan, source, gentle}: {plan: Plan; source: Pick<Source, 'seconds' | 'picturesPerSecond'>; gentle: boolean}, signal: AbortSignal, onProgress: (done: number) => void): Promise<Blob> => open(file, async ({input, video, sound}) => {
  const target = new BufferTarget()
  const output = new Output({format: new Mp4OutputFormat({fastStart: false, metadataFormat: 'udta'}), target})
  const [place, {creationTime}] = [await placeIn(input), await input.getMetadataTags()]
  output.setMetadataTags({creationTime: creationTime ?? null, ...place && {raw: {'©xyz': place}}})
  let done = 0
  const pictures = await smallerPictures(video, output, {...source, plan, gentle, signal}, now => onProgress(done = now))
  const conversion = sound && await Conversion.init({
    input, output, tracks: 'primary', showWarnings: false, composable: true, video: {discard: true}, trim: {start: 0}, // or late sound would come early
    audio: {codec: 'aac', ...!await isAac(sound) && {quality: new Quality({bitrate: SOUND_BITS})}},
  })
  if (conversion && conversion.discardedTracks.some(({track, reason}) => track === sound && reason !== 'discarded_by_user')) throw new Error('This browser can’t change its sound.')
  signal.addEventListener('abort', () => void conversion?.cancel())
  if (conversion) conversion.onProgress = () => onProgress(done) // or it could seem to be stuck
  await output.start()
  await Promise.all([pictures(), conversion?.execute()])
  await output.finalize()
  const made = new Blob([target.buffer!], {type: 'video/mp4'})
  await checkWhole(made, {video, sound})
  return made
})
