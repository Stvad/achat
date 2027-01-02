import * as texts from './texts'

/** For what nobody sets a limit to: the engine, the server and the browser's storage. Rejects then, though it can still finish later. */
export const inTime = <T>(work: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<never>((_, reject) => { timer = setTimeout(reject, ms, new Error(texts.noAnswerInTime)) })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}
/** Somebody waits for it before they see something, and there's a way without it. */
export const SOON_MS = 5000
