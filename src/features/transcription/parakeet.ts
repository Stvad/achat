import type {SpeechModel} from './transcriber'


/** Null if this device can transcribe, or else why not. */
export const whyNot = async (): Promise<string | null> => {
  if (!('gpu' in navigator)) return 'This browser can’t transcribe on the device. A newer one may.'
  const {checkSupport} = await import('parakeet.wgsl')
  const {supported, executionProfile, audioDecoding} = await checkSupport()
  // The package has a second model for chips without 16-bit numbers. achat doesn't host that one.
  return supported && executionProfile?.precision === 'fp16' && audioDecoding.available ? null : 'This device can’t transcribe by itself.'
}

export const openParakeet = async (): Promise<SpeechModel> => {
  const {createTranscriber} = await import('parakeet.wgsl')
  let onDownload: ((fraction: number) => void) | undefined
  let prepared = false
  const parakeet = createTranscriber({
    // achat's own copy. The package checks the hash of every file.
    modelUrls: {fp16: __SPEECH_MODEL__},
    onLoadProgress: ({phase, loadedBytes, totalBytes}) => {
      if (phase === 'weights' && loadedBytes && totalBytes) onDownload?.(loadedBytes / totalBytes)
    },
  })
  return {
    prepare: async (mayDownload, onProgress) => {
      prepared ||= await parakeet.loadCachedModel()
      if (prepared || !mayDownload) return prepared
      onDownload = onProgress
      // The package downloads only as part of transcribing.
      await parakeet.transcribe(silence())
      return (prepared = true)
    },
    transcribe: async (recording, maxSeconds = Infinity) => {
      const {text} = await parakeet.transcribe(recording, {
        onProgress: ({metrics}) => {
          if (metrics.processedAudioSeconds > maxSeconds) throw new Error('This recording is too long to do by itself. Tap to transcribe it.')
        },
      })
      return text
    },
    dispose: () => parakeet.dispose(),
  }
}

/** A second of it, in the one format that needs no decoding: 16 kHz, one channel, 16 bits. */
const silence = (): Blob => {
  const [rate, bytes] = [16_000, 32_000]
  const header = new DataView(new ArrayBuffer(44))
  const text = (at: number, value: string) => [...value].forEach((letter, i) => header.setUint8(at + i, letter.charCodeAt(0)))
  text(0, 'RIFF')
  header.setUint32(4, 36 + bytes, true)
  text(8, 'WAVEfmt ')
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true)
  header.setUint16(22, 1, true)
  header.setUint32(24, rate, true)
  header.setUint32(28, rate * 2, true)
  header.setUint16(32, 2, true)
  header.setUint16(34, 16, true)
  text(36, 'data')
  header.setUint32(40, bytes, true)
  return new Blob([header, new Uint8Array(bytes)], {type: 'audio/wav'})
}
