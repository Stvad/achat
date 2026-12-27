/** Loads at most `most` at once, the others after them. One that nobody wants any more when its turn comes isn't begun, and
 *  gives null. */
export const createTurns = (most: number) => {
  const waiting: (() => void)[] = []
  let busy = 0
  return async <Loaded>(load: () => Promise<Loaded>, isWanted: () => boolean): Promise<Loaded | null> => {
    if (busy < most) busy++
    else await new Promise<void>(resolve => waiting.push(resolve)) // and has the place of the one that's done
    try {
      return isWanted() ? await load() : null
    } finally {
      const next = waiting.shift()
      if (next) next()
      else busy--
    }
  }
}
