import type {ChatApi} from '@/chat/api'
import {toBars} from './bars'
import {webmToOgg} from './oggOpus'

export interface Recorded {
  id: string
  file: File
  durationMs: number
  waveform: readonly number[]
}

export type Recording =
  | {phase: 'none'; error?: string}
  | {phase: 'asking'}
  | {phase: 'recording'; since: number; levels: readonly number[]}
  | {phase: 'finishing' | 'sending'}
  | {phase: 'review'; recorded: Recorded; error?: string}

export interface Recorder {
  subscribe(listener: () => void): () => void
  of(roomId: string): Recording
  start(roomId: string): Promise<void>
  /** Ends it and keeps it, to listen to first. */
  finish(roomId: string): Promise<void>
  /** Ends it if need be. If it can't be sent, it's still there. */
  send(roomId: string): Promise<void>
  discard(roomId: string): void
}

/** What a microphone gives, cut down to what's needed here. */
export interface Capture {
  /** 0 to 1. */
  level(): number
  /** Resolves with the WebM once everything is in it. */
  stop(): Promise<Blob>
  cancel(): void
  /** It ended by itself, for example because of a phone call. */
  onEnded(listener: () => void): void
}

const TYPE = 'audio/webm;codecs=opus'
const LEVEL_MS = 100
/** As many as other apps send. */
const MAX_LEVELS = 100
const NONE: Recording = {phase: 'none'}

const explain = (error: unknown): string => {
  const {name, message} = error as Error
  if (name === 'NotAllowedError') return 'achat may not use the microphone. You can allow it in the settings for this site or app.'
  if (name === 'NotFoundError') return 'No microphone found.'
  return message
}

export const captureMicrophone = async (): Promise<Capture> => {
  if (!globalThis.MediaRecorder?.isTypeSupported(TYPE)) {
    throw new Error('This browser can’t record voice messages. An iPhone needs iOS 18.4 or newer.')
  }
  const stream = await navigator.mediaDevices.getUserMedia({audio: {channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true}})
  const context = new AudioContext()
  void context.resume()
  const analyser = context.createAnalyser()
  context.createMediaStreamSource(stream).connect(analyser)
  const samples = new Float32Array(analyser.fftSize)
  // A phone that turns its screen off stops recording.
  const awake = navigator.wakeLock?.request('screen').catch(() => null)
  const recorder = new MediaRecorder(stream, {mimeType: TYPE, audioBitsPerSecond: 32_000})
  const chunks: Blob[] = []
  recorder.ondataavailable = ({data}) => chunks.push(data)
  const stopped = new Promise<void>(resolve => recorder.addEventListener('stop', () => resolve(), {once: true}))
  const release = () => {
    stream.getTracks().forEach(track => track.stop())
    void context.close()
    void awake?.then(lock => lock?.release())
  }
  recorder.start()
  return {
    level: () => {
      analyser.getFloatTimeDomainData(samples)
      return Math.min(1, 4 * Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length))
    },
    stop: async () => {
      if (recorder.state !== 'inactive') recorder.stop()
      await stopped
      release()
      return new Blob(chunks)
    },
    cancel: () => {
      if (recorder.state !== 'inactive') recorder.stop()
      release()
    },
    onEnded: listener => {
      recorder.addEventListener('stop', listener)
      stream.getTracks().forEach(track => track.addEventListener('ended', listener))
    },
  }
}

/** Keeps recordings outside the page, one for each room, so going elsewhere in the app loses nothing. */
export const createRecorder = (chat: Pick<ChatApi, 'attachments'>, capture: () => Promise<Capture> = captureMicrophone): Recorder => {
  const listeners = new Set<() => void>()
  const states = new Map<string, Recording>()
  let active: {roomId: string; capture: Capture; levels: number[]; since: number; timer: ReturnType<typeof setInterval>} | null = null
  let count = 0

  const of = (roomId: string) => states.get(roomId) ?? NONE
  const set = (roomId: string, state: Recording) => {
    states.set(roomId, state)
    listeners.forEach(listener => listener())
  }
  const takeActive = (roomId: string) => {
    if (active?.roomId !== roomId) return null
    const taken = active
    active = null
    clearInterval(taken.timer)
    return taken
  }

  const finish = async (roomId: string) => {
    const {phase} = of(roomId)
    if (phase === 'asking') return set(roomId, NONE)
    const taken = takeActive(roomId)
    if (!taken) return
    set(roomId, {phase: 'finishing'})
    try {
      const {ogg, durationMs} = webmToOgg(new Uint8Array(await (await taken.capture.stop()).arrayBuffer()))
      const file = new File([ogg], 'Voice message.ogg', {type: 'audio/ogg'})
      const waveform = toBars(taken.levels, Math.min(MAX_LEVELS, Math.max(1, taken.levels.length)))
      set(roomId, {phase: 'review', recorded: {id: `recording-${++count}`, file, durationMs, waveform}})
    } catch (error) {
      set(roomId, {phase: 'none', error: explain(error)})
    }
  }

  return {
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    of,
    start: async roomId => {
      if (of(roomId).phase !== 'none') return
      if (active) await finish(active.roomId)
      const asking: Recording = {phase: 'asking'}
      set(roomId, asking)
      try {
        const started = await capture()
        // Left or cancelled while the browser was asking.
        if (of(roomId) !== asking) return started.cancel()
        const levels: number[] = []
        const since = Date.now()
        const timer = setInterval(() => {
          levels.push(started.level())
          set(roomId, {phase: 'recording', since, levels: levels.slice()})
        }, LEVEL_MS)
        active = {roomId, capture: started, levels, since, timer}
        started.onEnded(() => active?.capture === started && void finish(roomId))
        set(roomId, {phase: 'recording', since, levels: []})
      } catch (error) {
        if (of(roomId) === asking) set(roomId, {phase: 'none', error: explain(error)})
      }
    },
    finish,
    send: async roomId => {
      await finish(roomId)
      const state = of(roomId)
      if (state.phase !== 'review') return
      const {file, durationMs, waveform} = state.recorded
      set(roomId, {phase: 'sending'})
      try {
        await chat.attachments.send(roomId, {file, voice: {durationMs, waveform}})
        set(roomId, NONE)
      } catch (error) {
        set(roomId, {...state, error: `That didn’t send: ${(error as Error).message}`})
      }
    },
    discard: roomId => {
      takeActive(roomId)?.capture.cancel()
      set(roomId, NONE)
    },
  }
}
