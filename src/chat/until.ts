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
