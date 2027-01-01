import {useEffect, useMemo, useState} from 'react'
import {changesIn, type Piece} from './compare'
import type {Asked} from './compareWorker'

/** In characters of both. Below it, comparing is done before anybody could notice. */
const AT_ONCE = 1_000_000
/** Then all of the code is shown, as for what can't be compared. */
const LONGEST_MS = 20_000

/** What changed from one version to the next. Null if only all of the code says that, and undefined as long as it isn't known: large code is compared on a
 *  thread of its own. */
export const useChanges = (before: string, now: string): readonly Piece[] | null | undefined => {
  const isLong = before.length + now.length > AT_ONCE
  const atOnce = useMemo(() => (isLong ? undefined : changesIn(before, now)), [isLong, before, now])
  const asked = useMemo((): Asked => ({before, now}), [before, now])
  const [found, setFound] = useState<{asked: Asked; pieces: readonly Piece[] | null} | null>(null)
  useEffect(() => {
    if (!isLong) return
    const worker = new Worker(new URL('./compareWorker.ts', import.meta.url), {type: 'module'})
    const end = () => {
      clearTimeout(timer)
      worker.terminate()
    }
    const settle = (pieces: readonly Piece[] | null) => {
      end()
      setFound({asked, pieces})
    }
    const giveUp = (why: string) => {
      console.warn('Two versions couldn’t be compared', why)
      settle(null)
    }
    const timer = setTimeout(giveUp, LONGEST_MS, 'It took too long')
    worker.onmessage = ({data}: MessageEvent<readonly Piece[] | null>) => settle(data)
    worker.onerror = ({message}) => giveUp(message)
    worker.postMessage(asked)
    return end
  }, [isLong, asked])
  return isLong ? found?.asked === asked ? found.pieces : undefined : atOnce
}
