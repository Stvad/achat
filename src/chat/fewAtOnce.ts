/** It may still come to an end, but nobody waits for it any more. */
export class TookTooLong extends Error {}

/** Lets that many run at once, and the others after them, in the order they came. The engine sets no limit to how long something
 *  takes, so one that hasn't ended after `longestMs` fails, or it would hold up all the others. */
export const fewAtOnce = (most: number, longestMs: number) => {
  let running = 0
  const waiting: (() => void)[] = []
  return async <T>(act: () => Promise<T>): Promise<T> => {
    if (running < most) running++
    else await new Promise<void>(resolve => waiting.push(resolve)) // takes over the place of one that has ended
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([act(), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new TookTooLong('The server didn’t answer in time.')), longestMs)
      })])
    } finally {
      clearTimeout(timer)
      const next = waiting.shift()
      if (next) next()
      else running--
    }
  }
}
