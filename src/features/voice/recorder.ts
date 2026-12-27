import {stayOpen} from '@/app/stayOpen'
import type {ChatApi, Message} from '@/chat/api'
import {toBars} from './bars'
import type {Microphone} from './microphone'
import {webmToOgg} from './oggOpus'

export interface Recorded {
  id: string
  /** What it's kept as on this device. */
  kept: number
  file: File
  durationMs: number
  waveform: readonly number[]
  /** What it was made of, for `carry`. */
  raw: Raw
}
interface Raw {
  webm: ArrayBuffer
  levels: readonly number[]
}

export type Recording =
  | {phase: 'none'; error?: string}
  | {phase: 'asking'}
  /** `unkept` when it isn't all on the device, so that it's gone if achat closes. */
  | {phase: 'recording'; levels: readonly number[]; unkept?: boolean}
  | {phase: 'finishing'; kept: number}
  | {phase: 'sending'; recorded: Recorded}
  | {phase: 'review'; recorded: Recorded; error?: string; unkept?: boolean}

export interface Recorder {
  subscribe(listener: () => void): () => void
  of(roomId: string): Recording
  start(roomId: string): Promise<void>
  /** Ends it and keeps it, to listen to first. */
  finish(roomId: string): Promise<void>
  /** Ends it if need be. If it can't be sent, it's still there. `answered` is called once it's in line. */
  send(roomId: string, replyTo?: Message, answered?: () => void): Promise<void>
  /** Not what is being sent already. `because` is shown to the person. */
  discard(roomId: string, because?: string): void
  /** Takes what's recorded there to another room, unless that has a recording already. */
  carry(roomId: string, to: Recorder, toRoomId: string): Promise<void>
  /** The other half of that. False if there is one already. Resolves once nothing would be lost if achat closed: it's on
   *  the device, sent or thrown away. */
  take(roomId: string, raw: Raw, error?: string): Promise<boolean>
}

/** What a microphone gives, cut down to what's needed here. */
export interface Capture {
  /** 0 to 1. */
  level(): number
  /** Resolves with the WebM once everything is in it. */
  stop(): Promise<Blob>
  cancel(): void
  /** Now and then, with what was recorded since the last time. The WebM is all of these after each other. */
  onPiece(listener: (piece: Blob) => void): void
  /** It ended by itself, for example because of a phone call. */
  onEnded(listener: () => void): void
}

const TYPE = 'audio/webm;codecs=opus'
export const LEVEL_MS = 100
/** If achat closes, no more than this is missing from the end. */
const PIECE_MS = 1000
const PART = 'recording'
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
    recorder.start(PIECE_MS)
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
      onPiece: listener => recorder.addEventListener('dataavailable', ({data}) => listener(data)),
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

interface Piece {
  sound: ArrayBuffer
  /** Measured since the piece before. */
  levels: readonly number[]
}
const isPiece = (value: unknown): value is Piece => (value as Partial<Piece> | null)?.sound instanceof ArrayBuffer && Array.isArray((value as Piece).levels)

/** Keeps recordings outside the page, one for each room, so going elsewhere in the app loses nothing.
 *  They're on the device too, from the first second on, for when achat closes. */
export const createRecorder = ({attachments, drafts}: Pick<ChatApi, 'attachments' | 'drafts'>, capture: () => Promise<Capture> = captureMicrophone, microphone: Microphone = {free: () => null}): Recorder => {
  const listeners = new Set<() => void>()
  const states = new Map<string, Recording>()
  let active: {roomId: string; capture: Capture; kept: number; levels: number[]; timer: ReturnType<typeof setInterval>} | null = null
  /** Recorded here, and neither sent nor thrown away. Their pieces are still to be kept. */
  const wanted = new Set<number>()
  /** What to do when one goes that isn't all on the device. */
  const onlyHere = new Map<number, () => void>()

  const of = (roomId: string) => states.get(roomId) ?? NONE
  const set = (roomId: string, state: Recording) => {
    states.set(roomId, state)
    listeners.forEach(listener => listener())
  }
  const nextChange = () => new Promise<void>(resolve => {
    const once = () => {
      listeners.delete(once)
      resolve()
    }
    listeners.add(once)
  })
  /** The recording there that can be sent or thrown away. */
  const keptAt = (roomId: string): number | null => {
    if (active?.roomId === roomId) return active.kept
    const state = of(roomId)
    return state.phase === 'review' ? state.recorded.kept : state.phase === 'finishing' ? state.kept : null
  }
  const takeActive = (roomId: string) => {
    if (active?.roomId !== roomId) return null
    const taken = active
    active = null
    clearInterval(taken.timer)
    return taken
  }

  /** The page has the only copy of some of it. */
  const isOnlyHere = (roomId: string, kept: number, gone = () => {}) => {
    const letClose = stayOpen({unsent: true, handOver: async () => {
      await ended(roomId)
      const state = of(roomId)
      return 'recorded' in state && state.recorded.kept === kept ? {name: 'Voice message', file: state.recorded.file} : null
    }})
    onlyHere.set(kept, () => {
      letClose()
      gone()
    })
    const state = of(roomId)
    if (state.phase === 'review' && state.recorded.kept === kept) set(roomId, {...state, unkept: true})
  }
  const keepPieces = (roomId: string, kept: number, capture: Capture, levels: readonly number[]) => {
    let [count, measured] = [0, 0]
    wanted.add(kept)
    capture.onPiece(async piece => {
      const [index, since] = [count++, levels.slice(measured)]
      measured = levels.length
      const isKept = await piece.arrayBuffer()
        .then(sound => !wanted.has(kept) || drafts.files.keep(PART, roomId, kept, {sound, levels: since} satisfies Piece, index))
        .catch(() => false)
      if (!isKept && wanted.has(kept) && !onlyHere.has(kept)) isOnlyHere(roomId, kept)
    })
  }
  const letGo = (kept: number) => {
    wanted.delete(kept)
    onlyHere.get(kept)?.()
    onlyHere.delete(kept)
  }
  const forget = (roomId: string, kept: number) => {
    letGo(kept)
    void drafts.files.drop(PART, roomId, kept)
  }

  const review = (webm: ArrayBuffer, levels: readonly number[], kept: number, error?: string): Recording => ({phase: 'review', error, unkept: onlyHere.has(kept), recorded: {
    id: `recording-${kept}`, kept, ...toFile(webm, levels.length * LEVEL_MS), waveform: toBars(levels, Math.min(MAX_LEVELS, Math.max(1, levels.length))), raw: {webm, levels},
  }})

  const loaded = drafts.files.all(PART).then(async all => {
    for (const {place: roomId, id: kept, pieces} of all) {
      const whole = pieces.filter(isPiece)
      const levels = whole.flatMap(piece => piece.levels)
      const webm = await new Blob(whole.map(({sound}) => sound)).arrayBuffer()
      if (!webm.byteLength) forget(roomId, kept)
      // Someone who has just pressed the button must not send this one instead. It waits until achat opens again.
      else if (of(roomId).phase === 'none') set(roomId, review(webm, levels, kept, whole.length < pieces.length ? 'Part of this recording is missing, because it couldn’t be kept.' : undefined))
    }
  }).catch(error => console.warn('A recording that wasn’t sent couldn’t be brought back', error))

  const finish = async (roomId: string) => {
    const {phase} = of(roomId)
    if (phase === 'asking') return set(roomId, NONE)
    const taken = takeActive(roomId)
    if (!taken) return
    // Otherwise the page has the only copy, and nothing that needs much memory may start now.
    if (!onlyHere.has(taken.kept)) microphone.onUse?.()
    const finishing: Recording = {phase: 'finishing', kept: taken.kept}
    set(roomId, finishing)
    let state: Recording
    try {
      const webm = await (await taken.capture.stop()).arrayBuffer()
      if (!webm.byteLength) forget(roomId, taken.kept)
      state = review(webm, taken.levels, taken.kept)
    } catch (error) {
      letGo(taken.kept)
      state = {phase: 'none', error: explain(error)}
    }
    if (of(roomId) === finishing) set(roomId, state) // or it was thrown away meanwhile
  }

  /** Also when it began to end before, such as when the text box went. */
  const ended = async (roomId: string) => {
    await finish(roomId)
    while (of(roomId).phase === 'finishing') await nextChange()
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
        const kept = drafts.files.newId()
        const timer = setInterval(() => {
          levels.push(started.level())
          set(roomId, {phase: 'recording', levels: levels.slice(), unkept: onlyHere.has(kept)})
        }, LEVEL_MS)
        active = {roomId, capture: started, kept, levels, timer}
        keepPieces(roomId, kept, started, levels)
        started.onEnded(() => active?.capture === started && void finish(roomId))
        set(roomId, {phase: 'recording', levels: []})
        microphone.onUse?.()
      } catch (error) {
        if (of(roomId) === asking) set(roomId, {phase: 'none', error: explain(error)})
      }
    },
    finish,
    send: async (roomId, replyTo, answered) => {
      const asked = keptAt(roomId)
      await finish(roomId)
      const state = of(roomId)
      if (state.phase !== 'review' || state.recorded.kept !== asked) return
      const {file, durationMs, waveform, kept} = state.recorded
      set(roomId, {phase: 'sending', recorded: state.recorded})
      try {
        await attachments.send(roomId, {file, voice: {durationMs, waveform}, replyTo})
        answered?.()
        forget(roomId, kept)
        set(roomId, NONE)
      } catch (error) {
        set(roomId, {...state, unkept: onlyHere.has(kept), error: `That didn’t send: ${(error as Error).message}`})
      }
    },
    discard: (roomId, because) => {
      if (of(roomId).phase === 'sending') return // it may be there already
      const kept = keptAt(roomId)
      takeActive(roomId)?.capture.cancel()
      if (kept !== null) forget(roomId, kept)
      set(roomId, because ? {phase: 'none', error: because} : NONE)
    },
    carry: async (roomId, to, toRoomId) => {
      await loaded
      await ended(roomId)
      const state = of(roomId)
      if (state.phase !== 'review' || !(await to.take(toRoomId, state.recorded.raw, state.error)) || of(roomId) !== state) return
      forget(roomId, state.recorded.kept)
      set(roomId, NONE)
    },
    take: async (roomId, {webm, levels}, error) => {
      await loaded
      if (of(roomId).phase !== 'none') return false
      const kept = drafts.files.newId()
      wanted.add(kept)
      set(roomId, review(webm, levels, kept, error))
      const isKept = await drafts.files.keep(PART, roomId, kept, {sound: webm, levels} satisfies Piece)
      if (!isKept && wanted.has(kept)) await new Promise<void>(resolve => isOnlyHere(roomId, kept, resolve))
      return true
    },
  }
}
