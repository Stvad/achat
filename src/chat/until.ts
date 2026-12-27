const LOOK_MS = 300

/** Waits for something the engine doesn't announce. False if it takes too long, also when a look never ends. */
export const until = async (holds: () => boolean | Promise<boolean>, ms: number): Promise<boolean> => {
  let isLate = false
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<false>(resolve => {
    timer = setTimeout(() => {
      isLate = true
      resolve(false)
    }, ms)
  })
  const look = async () => {
    while (!isLate) {
      if (await holds()) return true
      await new Promise(resolve => setTimeout(resolve, LOOK_MS))
    }
    return false
  }
  return Promise.race([look(), late]).finally(() => clearTimeout(timer))
}

/** Rejects with `message` if that takes longer. The work itself isn't stopped. */
export const within = async <T>(ms: number, work: Promise<T>, message: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>
  const tooLong = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms) })
  return Promise.race([work, tooLong]).finally(() => clearTimeout(timer))
}
