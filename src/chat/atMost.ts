/** Runs no more than that many at once. Of those that wait, the newest goes first: it's what somebody looks at now. */
export const atMost = (most: number) => {
  let running = 0
  const waiting: (() => void)[] = []
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (running < most) running++
    else await new Promise<void>(resolve => { waiting.push(resolve) })
    try {
      return await work()
    } finally {
      const next = waiting.pop()
      if (next) next() // It takes this one's place.
      else running--
    }
  }
}
