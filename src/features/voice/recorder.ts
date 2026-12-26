import type {ChatApi, Message} from '@/chat/api'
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
  | {phase: 'recording'; levels: readonly number[]}
  | {phase: 'finishing' | 'sending'}
  | {phase: 'review'; recorded: Recorded; error?: string}

export interface Recorder {
  subscribe(listener: () => void): () => void
  of(roomId: string): Recording
  start(roomId: string): Promise<void>
  /** Ends it and keeps it, to listen to first. */
  finish(roomId: string): Promise<void>
  /** Ends it if need be. If it can't be sent, it's still there. `answered` is called once it's in line. */
  send(roomId: string, replyTo?: Message, answered?: () => void): Promise<void>
  /** `because` is shown to the person. */
  discard(roomId: string, because?: string): void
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
export const LEVEL_MS = 100
const STOP_MS = 3000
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
  const release = [() => stream.getTracks().forEach(track => track.stop())]
  const releaseAll = () => release.splice(0).forEach(act => act())
  try {
    const context = new AudioContext()
    release.push(() => void context.close())
    context.resume().catch(() => {}) // closed before it got going
    const analyser = context.createAnalyser()
    context.createMediaStreamSource(stream).connect(analyser)
    const samples = new Float32Array(analyser.fftSize)
    // A phone that turns its screen off stops recording.
    const awake = navigator.wakeLock?.request('screen').catch(() => null)
    release.push(() => void awake?.then(lock => lock?.release()))
    const recorder = new MediaRecorder(stream, {mimeType: TYPE, audioBitsPerSecond: 32_000})
    const chunks: Blob[] = []
    recorder.ondataavailable = ({data}) => chunks.push(data)
    const stopped = new Promise<void>(resolve => recorder.addEventListener('stop', () => resolve(), {once: true}))
    recorder.start()
    return {
      level: () => {
        analyser.getFloatTimeDomainData(samples)
        return Math.min(1, 4 * Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length))
      },
      stop: async () => {
        if (recorder.state !== 'inactive') recorder.stop()
        await Promise.race([stopped, new Promise(resolve => setTimeout(resolve, STOP_MS))])
        releaseAll()
        return new Blob(chunks)
      },
      cancel: () => {
        if (recorder.state !== 'inactive') recorder.stop()
        releaseAll()
      },
      onEnded: listener => {
        recorder.addEventListener('stop', listener)
        stream.getTracks().forEach(track => track.addEventListener('ended', listener))
      },
    }
  } catch (error) {
    releaseAll() // or the microphone would stay on
    throw error
  }
}

const toFile = (webm: ArrayBuffer, roughlyMs: number): Pick<Recorded, 'file' | 'durationMs'> => {
  if (!webm.byteLength) throw new Error('Nothing was recorded.')
  try {
    const {ogg, durationMs} = webmToOgg(new Uint8Array(webm))
    return {file: new File([ogg], 'Voice message.ogg', {type: 'audio/ogg'}), durationMs}
  } catch (error) {
    // Better one that some apps can't play than none.
    console.warn('Keeping a recording as WebM', error)
    return {file: new File([webm], 'Voice message.webm', {type: 'audio/webm'}), durationMs: roughlyMs}
  }
}

/** Counts for all recorders, because they share one player. */
let recordings = 0
/** Who has the microphone, for recorders that share it. */
export interface Microphone {
  /** Makes whoever asked for it last stop with it. */
  free(): Promise<void> | null
}

/** Keeps recordings outside the page, one for each room, so going elsewhere in the app loses nothing. */
export const createRecorder = (chat: Pick<ChatApi, 'attachments'>, capture: () => Promise<Capture> = captureMicrophone, microphone: Microphone = {free: () => null}): Recorder => {
  const listeners = new Set<() => void>()
  const states = new Map<string, Recording>()
  let active: {roomId: string; capture: Capture; levels: number[]; timer: ReturnType<typeof setInterval>} | null = null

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
    const finishing: Recording = {phase: 'finishing'}
    set(roomId, finishing)
    let state: Recording
    try {
      const sound = toFile(await (await taken.capture.stop()).arrayBuffer(), taken.levels.length * LEVEL_MS)
      const waveform = toBars(taken.levels, Math.min(MAX_LEVELS, Math.max(1, taken.levels.length)))
      state = {phase: 'review', recorded: {id: `recording-${++recordings}`, ...sound, waveform}}
    } catch (error) {
      state = {phase: 'none', error: explain(error)}
    }
    if (of(roomId) === finishing) set(roomId, state) // or it was thrown away meanwhile
  }

  const stop = () => {
    states.forEach((state, roomId) => state.phase === 'asking' && set(roomId, NONE))
    return active && finish(active.roomId)
  }

  return {
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    of,
    start: async roomId => {
      if (of(roomId).phase !== 'none') return
      // One that still waits for it doesn't get it any more.
      const freed = microphone.free()
      microphone.free = stop
      const asking: Recording = {phase: 'asking'}
      set(roomId, asking)
      if (freed) await freed
      if (of(roomId) !== asking) return
      try {
        const started = await capture()
        // Left or cancelled while the browser was asking.
        if (of(roomId) !== asking) return started.cancel()
        const levels: number[] = []
        const timer = setInterval(() => {
          levels.push(started.level())
          set(roomId, {phase: 'recording', levels: levels.slice()})
        }, LEVEL_MS)
        active = {roomId, capture: started, levels, timer}
        started.onEnded(() => active?.capture === started && void finish(roomId))
        set(roomId, {phase: 'recording', levels: []})
      } catch (error) {
        if (of(roomId) === asking) set(roomId, {phase: 'none', error: explain(error)})
      }
    },
    finish,
    send: async (roomId, replyTo, answered) => {
      await finish(roomId)
      const state = of(roomId)
      if (state.phase !== 'review') return
      const {file, durationMs, waveform} = state.recorded
      set(roomId, {phase: 'sending'})
      try {
        await chat.attachments.send(roomId, {file, voice: {durationMs, waveform}, replyTo})
        answered?.()
        set(roomId, NONE)
      } catch (error) {
        set(roomId, {...state, error: `That didn’t send: ${(error as Error).message}`})
      }
    },
    discard: (roomId, because) => {
      takeActive(roomId)?.capture.cancel()
      set(roomId, because ? {phase: 'none', error: because} : NONE)
    },
  }
}
