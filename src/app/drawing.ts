/** React draws whenever a message to itself arrives through a channel. In Safari those pass through the
 *  process that also has the databases, and when that one ends, the page never changes again. This has
 *  to be opened as early as React's, because a channel opened afterwards works. */
const {port1, port2} = new MessageChannel()
const ANSWER_MS = 1000

/** One question at a time: the channel has room for only one who waits for its answer. */
let asking: Promise<boolean> | null = null

export const canStillDraw = (): Promise<boolean> => asking ??= new Promise<boolean>(resolve => {
  port1.onmessage = () => resolve(true)
  port2.postMessage(null)
  setTimeout(() => resolve(false), ANSWER_MS)
}).finally(() => { asking = null })
