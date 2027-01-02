import type {Asked, Told} from './reader'

/** For all of it, the picture too. */
export const MOST_MS = 15_000

export interface Found {
  words?: {title: string; description: string}
  /** A small JPEG. */
  picture?: Blob
}
type Work = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>
const startWorker = (): Work => new Worker(new URL('./linkReader.ts', import.meta.url), {type: 'module'})

const isText = (value: unknown): value is string => typeof value === 'string'

/** Each link gets a worker of its own, which ends with it. `tell` hears of the words as soon as they're there, and then of the picture. Never
 *  rejects: if nothing comes, nothing is told. */
export const readLink = (asked: Asked, tell: (found: Found) => void, start: () => Work = startWorker): Promise<void> => new Promise(resolve => {
  const work = start()
  const end = () => {
    clearTimeout(timer)
    work.terminate()
    resolve()
  }
  const timer = setTimeout(end, MOST_MS)
  work.onerror = end
  work.onmessage = ({data: told}: MessageEvent<Told>) => {
    if (told === 'ready') work.postMessage(asked)
    else if (told === 'done') end()
    else if ('picture' in told) tell({picture: new Blob([told.picture], {type: 'image/jpeg'})})
    else if (isText(told.title) && isText(told.description)) tell({words: {title: told.title, description: told.description}})
  }
})
