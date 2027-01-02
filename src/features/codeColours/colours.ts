import type {CodeColours, CodePart} from '@/app/extensionPoints'
import type {Asked, Told} from './colourWorker'

/** Far more than it takes for code that somebody wrote, also on a slow phone. */
export const MOST_MS = 2000
/** Longer code stays plain. The worst takes four times as long for twice the length. */
export const LONGEST = 10_000
/** Blocks whose colours are remembered. */
export const KEPT = 100

type Work = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>
const startWorker = (): Work => new Worker(new URL('./colourWorker.ts', import.meta.url), {type: 'module'})

/** Works out colours in a worker, one block after the other. Somebody can write code for which highlight.js takes seconds, and
 *  nothing but ending the worker stops it. */
export const createColours = (start: () => Work = startWorker): CodeColours['find'] => {
  let running: {work: Work; isReady: boolean} | null = null
  let last: Promise<unknown> = Promise.resolve()
  const known = new Map<string, Promise<readonly CodePart[]>>()

  const ask = (asked: Asked) => new Promise<readonly CodePart[]>((resolve, reject) => {
    const worker = running ??= {work: start(), isReady: false}
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = () => {
      clearTimeout(timer)
      worker.work.terminate()
      running = null
    }
    // Loading it can take long on a slow connection, which says nothing about the code.
    const watch = () => {
      timer = setTimeout(() => {
        stop()
        console.warn('Code stays without colours, because they took too long')
        resolve([])
      }, MOST_MS)
    }
    worker.work.onerror = event => {
      stop()
      reject(new Error((event as ErrorEvent).message || 'The colours of code couldn’t be loaded.'))
    }
    worker.work.onmessage = ({data: told}: MessageEvent<Told>) => {
      if (told === 'ready') {
        worker.isReady = true
        watch()
      } else {
        clearTimeout(timer)
        resolve(told)
      }
    }
    if (worker.isReady) watch()
    worker.work.postMessage(asked)
  })

  return (code, language) => {
    if (code.length > LONGEST) return Promise.resolve([])
    const key = `${language}\n${code}`
    const before = known.get(key)
    if (before) return before
    const found = last.then(() => ask({code, language}))
    known.set(key, found)
    if (known.size > KEPT) known.delete(known.keys().next().value!)
    // Without a connection it can't be loaded the first time. Later it may.
    last = found.catch(() => { known.delete(key) })
    return found
  }
}
