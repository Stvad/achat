export interface SpeechModel {
  /** Gets it ready to work. False if it isn't on this device yet and may not be downloaded. */
  prepare(mayDownload: boolean, onProgress: (fraction: number) => void): Promise<boolean>
  /** `maxSeconds` is checked against the sound itself, not against what its sender says. */
  transcribe(recording: Blob, maxSeconds?: number): Promise<string>
  /** Frees its memory. It can't be used afterwards. */
  dispose(): void
}

export type Work =
  | {phase: 'waiting' | 'working' | 'needs-download'}
  | {phase: 'downloading'; fraction: number}
  | {phase: 'failed'; error: string}

export interface RunOptions {
  mayDownload?: boolean
  maxSeconds?: number
}

export interface Transcriber {
  subscribe(listener: () => void): () => void
  /** What's happening with it. Null when nothing is, or it's done. */
  of(id: string): Work | null
  /** Resolves with the text, or with null when `of` says why there is none. */
  run(id: string, load: () => Promise<Blob>, options?: RunOptions): Promise<string | null>
  /** Gets the model onto this device without a recording. `of('model')` says how it's going. */
  download(): Promise<boolean>
}

/** The model takes hundreds of megabytes of memory, which a phone may want back. */
export const IDLE_MS = 60_000
const MODEL = 'model'

/** One recording at a time, with a model that's loaded when needed. */
export const createTranscriber = ({open, notes}: {
  open: () => Promise<SpeechModel>
  /** Told when the model starts and stops being busy, to recognise a crash afterwards. */
  notes: {begin(): void; end(): void}
}): Transcriber => {
  const listeners = new Set<() => void>()
  const works = new Map<string, Work>()
  const running = new Map<string, Promise<string | null>>()
  let line: Promise<unknown> = Promise.resolve()
  let model: SpeechModel | null = null
  let idle: ReturnType<typeof setTimeout> | undefined

  const set = (id: string, work: Work | null) => {
    if (work) works.set(id, work)
    else works.delete(id)
    listeners.forEach(listener => listener())
  }
  const free = () => {
    model?.dispose()
    model = null
  }
  const inLine = <T,>(act: () => Promise<T>): Promise<T> => {
    const result = line.then(act)
    line = result.catch(() => {})
    return result
  }

  const useModel = async <T,>(id: string, mayDownload: boolean, act: (ready: SpeechModel) => Promise<T>): Promise<T | null> => {
    clearTimeout(idle)
    notes.begin()
    try {
      model ??= await open()
      const ready = await model.prepare(mayDownload, fraction => set(id, {phase: 'downloading', fraction}))
      if (!ready) {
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
      notes.end()
      idle = setTimeout(free, IDLE_MS)
    }
  }
  const explained = (id: string, act: () => Promise<string | null>) => async () => {
    try {
      return await act()
    } catch (error) {
      console.warn('Transcribing failed', error)
      set(id, {phase: 'failed', error: (error as Error).message})
      return null
    }
  }

  const start = (id: string, act: () => Promise<string | null>) => {
    const already = running.get(id)
    if (already) return already
    set(id, {phase: 'waiting'})
    const result = inLine(explained(id, act)).finally(() => running.delete(id))
    running.set(id, result)
    return result
  }

  return {
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    of: id => works.get(id) ?? null,
    run: (id, load, {mayDownload = false, maxSeconds} = {}) => start(id, async () => {
      const recording = await load()
      return useModel(id, mayDownload, async ready => (await ready.transcribe(recording, maxSeconds)).trim())
    }),
    download: async () => (await start(MODEL, () => useModel(MODEL, true, async () => ''))) !== null,
  }
}
