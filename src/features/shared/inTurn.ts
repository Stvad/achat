/** Nothing says when a download has got stuck. */
export const LONGEST_MS = 30_000

/** Loads at most `most` at once, the others after them. One that nobody wants any more when its turn comes isn't begun, and
 *  gives null. One that takes too long goes on, but no longer keeps the others waiting. */
export const createTurns = (most: number) => {
  const waiting: (() => void)[] = []
  let busy = 0
  const free = () => {
    const next = waiting.shift()
    if (next) next()
    else busy--
  }
  return async <Loaded>(load: () => Promise<Loaded>, isWanted: () => boolean): Promise<Loaded | null> => {
    if (busy < most) busy++
    else await new Promise<void>(resolve => waiting.push(resolve)) // and has the place of the one that's done
    if (!isWanted()) {
      free()
      return null
    }
    let isOver = false
    const end = () => {
      if (!isOver) free()
      isOver = true
    }
    const timer = setTimeout(end, LONGEST_MS)
    try {
      return await load()
    } finally {
      clearTimeout(timer)
      end()
    }
  }
}
