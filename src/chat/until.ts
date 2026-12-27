const LOOK_MS = 300

/** Waits for something the engine doesn't announce. False if it takes too long. */
export const until = async (holds: () => boolean | Promise<boolean>, ms: number): Promise<boolean> => {
  const end = Date.now() + ms
  while (!(await holds())) {
    if (Date.now() > end) return false
    await new Promise(resolve => setTimeout(resolve, LOOK_MS))
  }
  return true
}

/** Rejects with `message` if that takes longer. The work itself isn't stopped. */
export const within = async <T>(ms: number, work: Promise<T>, message: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>
  const tooLong = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms) })
  return Promise.race([work, tooLong]).finally(() => clearTimeout(timer))
}
