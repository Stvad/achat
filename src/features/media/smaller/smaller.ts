import type {Looked, Plan} from './plan'
import {isSafari, Stuck} from './safari'
import type {Asked, Told} from './smallerWorker'

/** Longer than a slow phone takes for the first pictures of a large video. */
export const STUCK_MS = 15_000
/** What a worker has for closing what it holds, before it's ended. */
export const CLOSE_MS = 1000
/** In a row, and only those that nothing explains. */
const TRIES = 2

export interface Smaller {
  /** Whether it's worth a look. */
  takes(file: File): boolean
  /** Null if this browser can't read it. Rejects when `signal` aborts, and with `Stuck` as `make`. */
  look(file: File, signal: AbortSignal): Promise<Looked | null>
  /** One at a time. Rejects if it can't be done, or when `signal` aborts. With `Stuck` only in Safari, if nothing can be until that was closed. `onProgress` hears 0 each time that it begins. */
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

/** One worker, for one thing. */
const ask = <Kind extends Told['kind']>(start: () => Work, asked: Asked, wanted: Kind, signal: AbortSignal, onProgress?: (done: number) => void) => new Promise<Extract<Told, {kind: Kind}>>((resolve, reject) => {
  signal.throwIfAborted()
  const work = start()
  const settled = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const end = (finish: () => void) => {
    settled.abort()
    clearTimeout(timer)
    finish()
  }
  // Safari has one line for the decoders of all pages, and what isn't closed can hold it up for good.
  const giveUp = (error: Error) => end(() => {
    work.onmessage = work.onerror = null
    work.postMessage({stop: true} satisfies Asked)
    setTimeout(() => work.terminate(), CLOSE_MS)
    reject(error)
  })
  const fail = (why: string) => giveUp(new Error(why))
  // In the background a browser may let it stand still. Safari ends it there, and sometimes the whole page: less often if it holds little.
  const watch = () => {
    clearTimeout(timer)
    if (isHidden() && isSafari()) fail('achat isn’t in front.')
    else if (!isHidden()) timer = setTimeout(() => giveUp(new Stuck()), STUCK_MS)
  }
  signal.addEventListener('abort', () => giveUp(signal.reason as Error), {signal: settled.signal})
  document.addEventListener('visibilitychange', watch, {signal: settled.signal})
  watch()
  work.onerror = event => fail((event as ErrorEvent).message || 'It couldn’t be started.')
  work.onmessage = ({data: told}: MessageEvent<Told>) => {
    watch()
    if (told.kind === 'progress') onProgress?.(told.done)
    else if (told.kind === 'failed') giveUp(told.isStuck ? new Stuck() : new Error(told.why))
    else if (told.kind === wanted) end(() => {
      work.terminate()
      resolve(told as Extract<Told, {kind: Kind}>)
    })
  }
  work.postMessage(asked)
})

/** Does it when somebody looks at achat, and again after what isn't its fault. The second try is `gentle`. */
const persist = async <Result>(signal: AbortSignal, act: (gentle: boolean) => Promise<Result>): Promise<Result> => {
  for (let failures = 0; ;) {
    await visible(signal)
    signal.throwIfAborted()
    let wasHidden = false
    const watched = new AbortController()
    document.addEventListener('visibilitychange', () => { wasHidden ||= isHidden() }, {signal: watched.signal})
    try {
      return await act(failures > 0)
    } catch (error) {
      signal.throwIfAborted()
      // Safari takes the decoder away when another app is in front, sometimes before it says that achat is hidden. Then the
      // failure before this one was that, too.
      if (error instanceof Stuck && isSafari() && !isHidden()) throw error
      failures = wasHidden || isHidden() ? 0 : failures + 1 // it can be hidden before the event says so
      console.warn(`A video couldn’t be made smaller${failures < TRIES ? ' yet' : ''}`, error)
      if (failures >= TRIES) throw error instanceof Stuck ? new Error(error.message) : error // elsewhere nothing says that it stays so
    } finally {
      watched.abort()
    }
  }
}

/** `canWork` says whether this browser has what it takes. */
export const createSmaller = (start: () => Work = startWorker, canWork = () => typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined'): Smaller => {
  let last: Promise<unknown> = Promise.resolve()
  const makeNow = (file: File, plan: Plan, source: Looked, signal: AbortSignal, onProgress: (done: number) => void): Promise<File> => persist(signal, async gentle => {
    onProgress(0)
    const {video} = await ask(start, {file, make: {plan, source, gentle}}, 'made', signal, onProgress)
    return new File([video], `${file.name.replace(/\.\w+$/, '')}.mp4`, {type: 'video/mp4', lastModified: file.lastModified})
  })
  return {
    takes: file => isVideo(file) && canWork(),
    look: (file, signal) => persist(signal, () => ask(start, {file}, 'looked', signal)).then(({found}) => found, (error: unknown) => {
      signal.throwIfAborted()
      if (error instanceof Stuck) throw error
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
