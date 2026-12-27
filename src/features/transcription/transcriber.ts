export interface SpeechModel {
  /** Gets it ready to work. False if it isn't on this device yet and may not be downloaded. */
  prepare(mayDownload: boolean, onProgress: (fraction: number) => void): Promise<boolean>
  /** `maxSeconds` is checked against the sound itself, not against what its sender says. */
  transcribe(recording: Blob, maxSeconds: number): Promise<string>
  /** Frees its memory. It can't be used afterwards. */
  dispose(): void
}

export type Work =
  /** `waiting` for another one, or `preparing` the model and the recording. */
  | {phase: 'waiting' | 'preparing' | 'working' | 'needs-download'}
  | {phase: 'downloading'; fraction: number}
  | {phase: 'failed'; error: string}

export interface RunOptions {
  mayDownload?: boolean
  /** Nobody asked for this one, so it must not cost much. */
  automatic?: boolean
}

export interface Transcriber {
  subscribe(listener: () => void): () => void
  /** What's happening with it. Null when nothing is, or it's done. */
  of(id: string): Work | null
  /** Resolves with the text, or with null when `of` says why there is none. */
  run(id: string, load: () => Promise<Blob>, options?: RunOptions): Promise<string | null>
  /** Gets the model onto this device without a recording. `of('model')` says how it's going. */
  download(): Promise<boolean>
  /** Loads the model if it's on this device, because a recording will probably follow. */
  getReady(): Promise<void>
  /** Frees the memory now, unless it's working. */
  rest(): void
  /** For good. What's still running ends as failed, and then this resolves. */
  stop(): Promise<void>
}

/** The model takes hundreds of megabytes of memory, which a phone may want back. But loading it
 *  again takes much longer than transcribing, and people send several messages in a row. */
export const IDLE_MS = 5 * 60_000
/** 15 minutes, or 4 hours after a tap. A small file can hold hours of silence, so both count. */
export const [AUTOMATIC_SECONDS, TAPPED_SECONDS] = [15 * 60, 4 * 60 * 60]
export const AUTOMATIC_BYTES = 10_000_000
export const TOO_LONG = 'This recording is too long.'
const [MODEL, READY] = ['model', 'ready']

/** One recording at a time, with a model that's loaded when needed. */
export const createTranscriber = ({open, onLoaded, inBackground = () => false}: {
  open: () => Promise<SpeechModel>
  /** Told when the model starts and stops taking up memory, to recognise a crash afterwards. */
  onLoaded: (loaded: boolean) => void
  /** Then the model goes as soon as its work is done. */
  inBackground?: () => boolean
}): Transcriber => {
  const listeners = new Set<() => void>()
  const works = new Map<string, Work>()
  const running = new Map<string, Promise<string | null>>()
  let line: Promise<unknown> = Promise.resolve()
  let model: SpeechModel | null = null
  let idle: ReturnType<typeof setTimeout> | undefined
  let stopped = false

  const set = (id: string, work: Work | null) => {
    if (work) works.set(id, work)
    else works.delete(id)
    listeners.forEach(listener => listener())
  }
  const free = () => {
    clearTimeout(idle)
    model?.dispose()
    model = null
    onLoaded(false)
  }

  const goOn = () => {
    if (stopped) throw new Error('Signed out.')
  }
  /** After a failure the model's state can't be trusted. */
  const orFree = async <Result>(work: () => Promise<Result>): Promise<Result> => {
    try {
      return await work()
    } catch (error) {
      free()
      throw error
    }
  }

  const loadModel = (id: string, mayDownload: boolean) => orFree(async () => {
    onLoaded(true)
    model ??= await open()
    goOn() // later, `free` ends whatever the model is doing
    if (await model.prepare(mayDownload, fraction => set(id, {phase: 'downloading', fraction}))) return true
    set(id, {phase: 'needs-download'})
    return false
  })

  /** `sound` may fail without costing the model, or each message that can't be fetched would load it again. */
  const useModel = async (id: string, mayDownload: boolean, sound?: Promise<Blob>, maxSeconds = 0): Promise<string | null> => {
    goOn()
    clearTimeout(idle)
    set(id, {phase: 'preparing'})
    try {
      if (!(await loadModel(id, mayDownload))) return null
      const recording = await sound
      goOn()
      set(id, {phase: 'working'})
      const text = recording ? await orFree(() => model!.transcribe(recording, maxSeconds)) : ''
      set(id, null)
      return text.trim()
    } finally {
      clearTimeout(idle)
      if (model) idle = setTimeout(free, inBackground() ? 0 : IDLE_MS)
    }
  }

  const start = (id: string, act: () => Promise<string | null>) => {
    const already = running.get(id)
    if (already) return already
    // Behind the model alone, it's being prepared for this one.
    const behindAnother = [...running.keys()].some(other => other !== READY)
    set(id, {phase: behindAnother ? 'waiting' : 'preparing'})
    const result = line.then(act).catch((error: Error) => {
      console.warn('Transcribing failed', error)
      set(id, {phase: 'failed', error: error.message})
      return null
    }).finally(() => running.delete(id))
    line = result
    running.set(id, result)
    return result
  }

  return {
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    of: id => works.get(id) ?? null,
    run: (id, load, {mayDownload = false, automatic = false} = {}) => start(id, () => {
      goOn()
      const sound = load().then(recording => {
        if (automatic && recording.size > AUTOMATIC_BYTES) throw new Error(TOO_LONG)
        return recording
      })
      sound.catch(() => {}) // it's told once the model is there
      return useModel(id, mayDownload, sound, automatic ? AUTOMATIC_SECONDS : TAPPED_SECONDS)
    }),
    download: async () => (await start(MODEL, () => useModel(MODEL, true))) !== null,
    getReady: async () => void (await start(READY, () => useModel(READY, false))),
    rest: () => {
      if (!running.size) free()
    },
    stop: () => {
      stopped = true
      free()
      return line.then(() => {})
    },
  }
}
