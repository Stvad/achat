import {TOO_LONG, type SpeechModel} from './transcriber'

/** Null if this device can transcribe, or else why not. */
export const whyNot = async (): Promise<string | null> => {
  if (!('gpu' in navigator)) return 'This browser can’t transcribe on the device. A newer one may.'
  const {checkSupport} = await import('parakeet.wgsl')
  const {supported, executionProfile, audioDecoding} = await checkSupport()
  // The package has a second model for chips without 16-bit numbers. achat doesn't host that one.
  return supported && executionProfile?.precision === 'fp16' && audioDecoding.available ? null : 'This device can’t transcribe by itself.'
}

/** The package keeps decoded sound in the browser's private storage while it works. If the app ends
 *  meanwhile, it leaves that there for a day or more. */
export const removeDecodedSound = async (): Promise<void> => {
  try {
    await (await navigator.storage.getDirectory()).removeEntry('parakeet-wgsl-audio-decoding', {recursive: true})
  } catch (error) {
    if ((error as Error).name !== 'NotFoundError') console.warn('Decoded sound may be left in this browser', error)
  }
}

const [BYTES_PER_SECOND, SPARE_BYTES, LOOK_MS] = [32_000, 100_000_000, 500]
/** The package decodes a whole file to disk as fast as it can, and says nothing about it. A browser
 *  that runs out of space clears everything, keys included. */
const watchDecodedSound = async (maxSeconds: number, onTooMuch: () => void) => {
  const used = async () => (await navigator.storage.estimate().catch(() => ({usage: 0}))).usage ?? 0
  const before = await used()
  const timer = setInterval(() => void used().then(now => now - before > maxSeconds * BYTES_PER_SECOND + SPARE_BYTES && onTooMuch()), LOOK_MS)
  return () => clearInterval(timer)
}

export const DOWNLOAD_MB = 405
/** How much of the model is on this device. Each of its files is kept as it arrives, so ending the
 *  app during the download leaves a part. */
export const downloaded = async (): Promise<'nothing' | 'part' | 'all'> => {
  const {assetCount, sizeBytes} = await (await import('parakeet.wgsl')).getModelCacheInfo()
  return sizeBytes >= DOWNLOAD_MB * 1e6 ? 'all' : assetCount ? 'part' : 'nothing'
}
export const removeDownload = async (): Promise<void> => (await import('parakeet.wgsl')).deleteCachedModels()

export const openParakeet = async (): Promise<SpeechModel> => {
  const {createTranscriber} = await import('parakeet.wgsl')
  await removeDecodedSound()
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
    transcribe: async (recording, maxSeconds) => {
      const tooLong = new AbortController()
      const stopWatching = await watchDecodedSound(maxSeconds, () => tooLong.abort())
      try {
        return (await parakeet.transcribe(recording, {
          signal: tooLong.signal,
          onProgress: ({metrics}) => {
            if (metrics.processedAudioSeconds > maxSeconds) tooLong.abort()
          },
        })).text
      } catch (error) {
        throw tooLong.signal.aborted ? new Error(TOO_LONG) : error
      } finally {
        stopWatching()
      }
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
