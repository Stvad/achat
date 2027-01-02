import {useEffect, useMemo, useState} from 'react'
import {askWorker} from './askWorker'
import {changesIn, type Piece} from './compare'
import type {Asked} from './compareWorker'

/** In characters of both. Below it, comparing is done before anybody could notice. */
const AT_ONCE = 1_000_000

/** What changed from one version to the next. Null if only all of the code says that, and undefined as long as it isn't known: large code is compared on a
 *  thread of its own. */
export const useChanges = (before: string, now: string): readonly Piece[] | null | undefined => {
  const isLong = before.length + now.length > AT_ONCE
  const atOnce = useMemo(() => (isLong ? undefined : changesIn(before, now)), [isLong, before, now])
  const asked = useMemo((): Asked => ({before, now}), [before, now])
  const [found, setFound] = useState<{asked: Asked; pieces: readonly Piece[] | null} | null>(null)
  useEffect(() => {
    if (!isLong) return
    return askWorker<readonly Piece[]>(() => new Worker(new URL('./compareWorker.ts', import.meta.url), {type: 'module'}), asked, pieces => setFound({asked, pieces}), 'Two versions couldn’t be compared')
  }, [isLong, asked])
  return isLong ? found?.asked === asked ? found.pieces : undefined : atOnce
}
