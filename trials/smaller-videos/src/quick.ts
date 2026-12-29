import {EncodedPacket, EncodedVideoPacketSource, type InputVideoTrack, type Output, VideoSampleSink} from 'mediabunny'
import type {Plan} from './plan'

/** H.264, which everything plays. Safari 27.0 stops for good with a better profile than the simplest (WebKit bug 324827),
 *  and doesn't say which version it is. */
const codecFor = ({width, height}: Plan) => {
  const isSafari = !('chrome' in globalThis) && /AppleWebKit/.test(navigator.userAgent) && !/Chrom/.test(navigator.userAgent)
  return `avc1.${isSafari ? '4240' : '6400'}${width * height <= 1280 * 720 ? '1f' : width * height <= 1920 * 1088 ? '28' : '32'}` // the last for tall screen recordings
}

const MOST_WAITING = 4
const SECONDS_BETWEEN_KEYS = 4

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

/** The pictures as they come from the decoder go to the encoder, which scales them to the size it was set up for. How they're
 *  turned is only written into the file, as phones do. HDR takes the way over a canvas: encoders don't turn it into
 *  what other screens can show. */
export const quickPictures = async (track: InputVideoTrack, output: Output, plan: Plan, isHdr: boolean, seconds: number, onProgress: (done: number) => void) => {
  const rotation = await track.getRotation()
  const [width, height] = rotation % 180 ? [plan.height, plan.width] : [plan.width, plan.height]
  const source = new EncodedVideoPacketSource('avc')
  output.addVideoTrack(source, {rotation})

  const canvas = isHdr ? new OffscreenCanvas(width, height) : null
  const context = canvas?.getContext('2d', {alpha: false})
  if (context) context.imageSmoothingQuality = 'medium' // 'high' takes twice as long in WebKit
  const drawn = (frame: VideoFrame) => {
    if (!canvas || !context) return frame
    context.drawImage(frame, 0, 0, width, height)
    const flat = new VideoFrame(canvas, {timestamp: frame.timestamp, duration: frame.duration ?? undefined})
    frame.close()
    return flat
  }

  return async () => {
    let failed: unknown = null
    let written = Promise.resolve()
    const encoder = new VideoEncoder({
      output: (chunk, meta) => {
        written = written.then(() => source.add(EncodedPacket.fromEncodedChunk(chunk), meta)).catch(error => { failed ??= error })
      },
      error: error => { failed ??= error },
    })
    encoder.configure({codec: codecFor(plan), width, height, bitrate: plan.bitsPerSecond, bitrateMode: 'variable', avc: {format: 'avc'}})
    const keeps = thinner(plan.picturesPerSecond)
    let lastKey = -Infinity
    for await (using sample of new VideoSampleSink(track).samples()) {
      if (failed) break
      if (!keeps(sample.timestamp)) continue
      while (encoder.encodeQueueSize >= MOST_WAITING && !failed) await new Promise(resolve => encoder.addEventListener('dequeue', resolve, {once: true}))
      if (failed) break
      const frame = drawn(sample.toVideoFrame())
      const keyFrame = sample.timestamp - lastKey >= SECONDS_BETWEEN_KEYS
      if (keyFrame) lastKey = sample.timestamp
      encoder.encode(frame, {keyFrame})
      frame.close()
      onProgress(Math.min(1, sample.timestamp / seconds))
    }
    if (!failed) await encoder.flush()
    await written
    if (failed) throw failed
    encoder.close()
    source.close()
  }
}
