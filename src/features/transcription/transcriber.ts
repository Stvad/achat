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
  /** Frees the memory now, or after what it's in use for, unless more is asked for meanwhile. */
  rest(): void
  /** For good. What's still running ends as failed, and then this resolves. */
  stop(): Promise<void>
}

/** The model takes hundreds of megabytes of memory, which a phone may want back. But loading it
 *  takes longer than transcribing a short message (decision 5), and people send several messages in a row. */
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
  let inUse = false
  let restAfter = false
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
    if (!stopped) onLoaded(false) // or it would speak for the one that came after it
  }

  const goOn = () => {
    if (stopped) throw new Error('Signed out.')
  }

  const useModel = async (id: string, mayDownload: boolean, act: (ready: SpeechModel) => Promise<string>): Promise<string | null> => {
    goOn()
    clearTimeout(idle)
    inUse = true
    try {
      onLoaded(true)
      model ??= await open()
      goOn() // later, `free` ends whatever the model is doing
      if (!(await model.prepare(mayDownload, fraction => set(id, {phase: 'downloading', fraction})))) {
        free()
        set(id, {phase: 'needs-download'})
        return null
      }
      set(id, {phase: 'working'})
      const result = await act(model)
      set(id, null)
      return result
    } catch (error) {
      free() // after a failure its state can't be trusted
      throw error
    } finally {
      inUse = false
      clearTimeout(idle)
      if (model) idle = setTimeout(free, restAfter || inBackground() ? 0 : IDLE_MS)
    }
  }

  /** Not when only the model is being loaded, because that's for whoever asks next. */
  const isBehindAnother = () => [...running.keys()].some(id => id !== READY)
  const start = (id: string, act: () => Promise<string | null>) => {
    restAfter = false
    const already = running.get(id)
    if (already) return already
    set(id, {phase: isBehindAnother() ? 'waiting' : 'preparing'})
    const result = line.then(() => {
      goOn()
      set(id, {phase: 'preparing'})
      return act()
    }).catch((error: Error) => {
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
    run: (id, load, {mayDownload = false, automatic = false} = {}) => {
      // While the model is loaded for it, there's time to fetch the recording.
      const early = stopped || running.has(id) || isBehindAnother() ? undefined : load()
      early?.catch(() => {}) // it's told when its turn comes
      return start(id, async () => {
        const recording = await (early ?? load())
        if (automatic && recording.size > AUTOMATIC_BYTES) throw new Error(TOO_LONG)
        return useModel(id, mayDownload, async ready => (await ready.transcribe(recording, automatic ? AUTOMATIC_SECONDS : TAPPED_SECONDS)).trim())
      })
    },
    download: async () => (await start(MODEL, () => useModel(MODEL, true, async () => ''))) !== null,
    getReady: async () => void (await start(READY, async () => {
      if (!inBackground()) return useModel(READY, false, async () => '')
      set(READY, null)
      return null
    })),
    rest: () => {
      if (inUse) restAfter = true
      else free()
    },
    stop: () => {
      free()
      stopped = true
      return line.then(() => {})
    },
  }
}
