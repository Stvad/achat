import {useEffect, useMemo, useState} from 'react'
import {compare, type Part} from './compare'
import type {Asked} from './compareWorker'

/** In characters of both. Below it, comparing is done before anybody could notice. */
const AT_ONCE = 1_000_000
/** Then all of the code is shown, as for what can't be compared. */
const LONGEST_MS = 20_000

const compareElsewhere = (asked: Asked, signal: AbortSignal) => new Promise<readonly Part[] | null>((resolve, reject) => {
  const worker = new Worker(new URL('./compareWorker.ts', import.meta.url), {type: 'module'})
  const timer = setTimeout(reject, LONGEST_MS, new Error('Comparing took too long'))
  worker.onmessage = ({data}: MessageEvent<readonly Part[] | null>) => resolve(data)
  worker.onerror = event => reject(new Error(event.message || 'Comparing failed'))
  signal.addEventListener('abort', () => {
    clearTimeout(timer)
    worker.terminate()
  })
  worker.postMessage(asked)
})

/** What changed from one version to the next (`compare`). Undefined as long as that isn't known: large code is compared on a thread of its own. */
export const useParts = (before: string, now: string): readonly Part[] | null | undefined => {
  const isLong = before.length + now.length > AT_ONCE
  const atOnce = useMemo(() => (isLong ? undefined : compare(before, now)), [isLong, before, now])
  const asked = useMemo((): Asked => ({before, now}), [before, now])
  const [found, setFound] = useState<{asked: Asked; parts: readonly Part[] | null} | null>(null)
  useEffect(() => {
    if (!isLong) return
    const over = new AbortController()
    const settle = (parts: readonly Part[] | null) => {
      if (!over.signal.aborted) setFound({asked, parts})
      over.abort()
    }
    compareElsewhere(asked, over.signal).then(settle, error => {
      console.warn('Two versions couldn’t be compared', error)
      settle(null)
    })
    return () => over.abort()
  }, [isLong, asked])
  return isLong ? found?.asked === asked ? found.parts : undefined : atOnce
}
