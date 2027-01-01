/** For what nobody sets a limit to: the engine, the server and the browser's storage. Rejects then, though it can still finish later. */
export const inTime = <T>(work: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<never>((_, reject) => { timer = setTimeout(reject, ms, new Error('The server didn’t answer in time.')) })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}
/** Somebody waits for it before they see something, and there's a way without it. */
export const SOON_MS = 5000
/** For code, which can be a file of some megabytes, on a slow connection. */
export const FILE_MS = 180_000
