/** React draws whenever a message to itself arrives through a channel. In Safari those pass through the
 *  process that also has the databases, and when that one ends, the page never changes again. This has
 *  to be opened as early as React's, because a channel opened afterwards works. */
const {port1, port2} = new MessageChannel()
const ANSWER_MS = 1000

export const canStillDraw = (): Promise<boolean> => new Promise(resolve => {
  port1.onmessage = () => resolve(true)
  port2.postMessage(null)
  // Twice, because in Safari a timer that's due goes before a message that's waiting, when the page was busy for so long.
  setTimeout(() => setTimeout(() => resolve(false), 100), ANSWER_MS)
})
