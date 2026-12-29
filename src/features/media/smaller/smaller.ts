import type {Looked, Plan} from './plan'
import {isSafari} from './safari'
import type {Asked, Told} from './smallerWorker'

/** Longer than a slow phone takes for the first pictures of a large video. */
export const STUCK_MS = 30_000
/** In a row, and only those that nothing explains. */
const TRIES = 2

export interface Smaller {
  /** Whether it's worth a look. */
  takes(file: File): boolean
  /** Null if this browser can't read it. */
  look(file: File, signal: AbortSignal): Promise<Looked | null>
  /** One at a time. Rejects if it can't be done, or when `signal` aborts. `onProgress` hears 0 each time that it begins. */
  make(file: File, plan: Plan, source: Looked, signal: AbortSignal, onProgress: (done: number) => void): Promise<File>
}

type Work = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>
const startWorker = (): Work => new Worker(new URL('./smallerWorker.ts', import.meta.url), {type: 'module'})

const isVideo = ({type, name}: File) => /^video\/(mp4|quicktime|x-m4v)$/.test(type) || (!type && /\.(mp4|mov|m4v)$/i.test(name))
const isHidden = () => document.visibilityState === 'hidden'

/** Resolves when somebody looks at achat, or `signal` aborts. */
const visible = (signal: AbortSignal) => new Promise<void>(resolve => {
  const settled = new AbortController()
  const check = () => {
    if (isHidden() && !signal.aborted) return
    settled.abort()
    resolve()
  }
  document.addEventListener('visibilitychange', check, {signal: settled.signal})
  signal.addEventListener('abort', check, {signal: settled.signal})
  check()
})

/** One worker, for one thing. Its end frees all that it held, also when it's stuck. */
const ask = <Kind extends Told['kind']>(start: () => Work, asked: Asked, wanted: Kind, signal: AbortSignal, onProgress?: (done: number) => void) => new Promise<Extract<Told, {kind: Kind}>>((resolve, reject) => {
  signal.throwIfAborted()
  const work = start()
  const settled = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const end = (finish: () => void) => {
    settled.abort()
    clearTimeout(timer)
    work.terminate()
    finish()
  }
  const fail = (why: string) => end(() => reject(new Error(why)))
  // In the background a browser may let it stand still. Safari ends it there, and sometimes the whole page: less often if it holds little.
  const watch = () => {
    clearTimeout(timer)
    if (isHidden() && isSafari()) fail('achat isn’t in front.')
    else if (!isHidden()) timer = setTimeout(() => fail('It got stuck.'), STUCK_MS)
  }
  signal.addEventListener('abort', () => end(() => reject(signal.reason as Error)), {signal: settled.signal})
  document.addEventListener('visibilitychange', watch, {signal: settled.signal})
  watch()
  work.onerror = event => fail((event as ErrorEvent).message || 'It couldn’t be started.')
  work.onmessage = ({data: told}: MessageEvent<Told>) => {
    watch()
    if (told.kind === 'progress') onProgress?.(told.done)
    else if (told.kind === 'failed') fail(told.why)
    else if (told.kind === wanted) end(() => resolve(told as Extract<Told, {kind: Kind}>))
  }
  work.postMessage(asked)
})

/** `canWork` says whether this browser has what it takes. */
export const createSmaller = (start: () => Work = startWorker, canWork = () => typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined'): Smaller => {
  let last: Promise<unknown> = Promise.resolve()
  const makeNow = async (file: File, plan: Plan, source: Looked, signal: AbortSignal, onProgress: (done: number) => void): Promise<File> => {
    for (let failures = 0; ;) {
      await visible(signal)
      signal.throwIfAborted()
      onProgress(0)
      let wasHidden = false
      const watched = new AbortController()
      document.addEventListener('visibilitychange', () => { wasHidden ||= isHidden() }, {signal: watched.signal})
      try {
        const {video} = await ask(start, {file, make: {plan, source}}, 'made', signal, onProgress)
        return new File([video], `${file.name.replace(/\.\w+$/, '')}.mp4`, {type: 'video/mp4', lastModified: file.lastModified})
      } catch (error) {
        signal.throwIfAborted()
        // Safari takes the decoder away when another tab is in front, sometimes before it says that this one is hidden. Then the
        // failure before this one was that, too.
        failures = wasHidden ? 0 : failures + 1
        console.warn('A video couldn’t be made smaller', error)
        if (failures >= TRIES) throw error
      } finally {
        watched.abort()
      }
    }
  }
  return {
    takes: file => isVideo(file) && canWork(),
    look: (file, signal) => ask(start, {file}, 'looked', signal).then(({found}) => found, error => {
      signal.throwIfAborted()
      console.warn('A video can’t be made smaller here', error)
      return null
    }),
    make: (...given) => {
      const made = last.then(() => makeNow(...given))
      last = made.catch(() => {})
      const signal = given[3]
      // Whoever gave it up needn't wait for its turn.
      return Promise.race([made, new Promise<never>((_, reject) => {
        const stop = () => reject(signal.reason as Error)
        if (signal.aborted) stop()
        else signal.addEventListener('abort', stop, {once: true})
      })])
    },
  }
}

export const smaller = createSmaller()
