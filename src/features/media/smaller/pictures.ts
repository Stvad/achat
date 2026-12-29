import {EncodedPacket, EncodedVideoPacketSource, type InputVideoTrack, type Output, VideoSampleSink} from 'mediabunny'
import {thinner, type Plan} from './plan'
import {isSafari, soon} from './safari'

/** H.264, which everything plays. Safari 27.0 stops for good with a better profile than the simplest (WebKit bug 324827),
 *  and doesn't say which version it is. */
const codecFor = ({width, height}: Pick<Plan, 'width' | 'height'>) => {
  return `avc1.${isSafari() ? '4240' : '6400'}${width * height <= 1280 * 720 ? '1f' : width * height <= 1920 * 1088 ? '28' : '32'}` // the last for tall screen recordings
}
const configFor = (plan: Plan, isTurned: boolean, framerate: number): VideoEncoderConfig => ({
  codec: codecFor(plan), ...(isTurned ? {width: plan.height, height: plan.width} : {width: plan.width, height: plan.height}),
  bitrate: plan.bitsPerSecond, bitrateMode: 'variable', framerate, avc: {format: 'avc'},
})

/** More take memory and make nothing faster. */
const MOST_WAITING = 4
/** Each one that stands by itself takes many bits. */
const SECONDS_BETWEEN_KEYS = 10

/** Gives what makes the pictures of `track` those of `plan`. They go from the decoder to the encoder, which scales them: a canvas takes up
 *  to 17 times as long in WebKit. How they're turned is only written into the file, as phones do. HDR does go over a canvas, because
 *  encoders don't turn it into what other screens can show. */
export const smallerPictures = async (track: InputVideoTrack, output: Output, {plan, seconds, picturesPerSecond, gentle, signal}: {plan: Plan; seconds: number; picturesPerSecond: number; gentle: boolean; signal: AbortSignal}, onProgress: (done: number) => void) => {
  const rotation = await track.getRotation()
  const config = configFor(plan, rotation % 180 !== 0, Math.max(1, Math.round(plan.picturesPerSecond ?? picturesPerSecond)))
  const reading = await track.getDecoderConfig()
  const canBe = (hardwareAcceleration: HardwareAcceleration) => soon(Promise.all([VideoEncoder.isConfigSupported({...config, hardwareAcceleration}), VideoDecoder.isConfigSupported({...reading!, hardwareAcceleration})])
    .then(answers => answers.every(({supported}) => supported)))
  const hardwareAcceleration = gentle && await canBe('prefer-software') ? 'prefer-software' : 'no-preference'
  if (!await canBe(hardwareAcceleration)) throw new Error('This browser can’t read the pictures, or write them in the format needed.')
  const source = new EncodedVideoPacketSource('avc')
  output.addVideoTrack(source, {rotation})

  const canvas = await track.hasHighDynamicRange() ? new OffscreenCanvas(config.width, config.height) : null
  const context = canvas?.getContext('2d', {alpha: false})
  if (context) context.imageSmoothingQuality = 'medium' // 'high' takes twice as long in WebKit
  const drawn = (frame: VideoFrame) => {
    if (!canvas || !context) return frame
    context.drawImage(frame, 0, 0, config.width, config.height)
    const flat = new VideoFrame(canvas, {timestamp: frame.timestamp, duration: frame.duration ?? undefined})
    frame.close()
    return flat
  }

  return async () => {
    const failures: unknown[] = []
    let written = Promise.resolve()
    const encoder = new VideoEncoder({
      output: (chunk, meta) => {
        written = written.then(() => source.add(EncodedPacket.fromEncodedChunk(chunk), meta)).catch(error => void failures.push(error))
      },
      error: error => failures.push(error),
    })
    encoder.configure({...config, hardwareAcceleration})
    const pictures = new VideoSampleSink(track, {hardwareAcceleration}).samples(0) // without what somebody cut off, which is still in the file
    const close = () => {
      if (encoder.state !== 'closed') encoder.close()
      void pictures.return()
    }
    signal.addEventListener('abort', close)
    const keeps = thinner(plan.picturesPerSecond)
    let lastKey = -Infinity
    for await (using sample of pictures) {
      signal.throwIfAborted()
      if (!keeps(sample.timestamp)) continue
      while (encoder.encodeQueueSize >= MOST_WAITING && !failures.length) await new Promise(resolve => encoder.addEventListener('dequeue', resolve, {once: true}))
      if (failures.length) break
      const frame = drawn(sample.toVideoFrame())
      const keyFrame = sample.timestamp - lastKey >= SECONDS_BETWEEN_KEYS
      if (keyFrame) lastKey = sample.timestamp
      encoder.encode(frame, {keyFrame})
      frame.close()
      onProgress(Math.min(1, Math.max(0, sample.timestamp / seconds)))
    }
    if (!failures.length) await encoder.flush()
    await written
    if (failures.length) throw failures[0]
    encoder.close()
    source.close()
  }
}
