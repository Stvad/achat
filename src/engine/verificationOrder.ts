import {urlOf} from './syncBrake'

const STEP = /\/sendToDevice\/m\.key\.verification\.(mac|done)\//
/** The engine asks for nothing new while it waits to send something, so this holds up all chats. */
const LONGEST_MS = 10_000

/** Stands between the engine and the network, because the engine sends the last two messages of a comparison of emoji by two
 *  ways that don't wait for each other. The other device drops a "done" that comes before the "mac" that confirms the emoji, and
 *  then waits for one in vain. So a "done" waits for each "mac" that is on its way. If one fails, the engine doesn't try again. */
export const keepVerificationOrder = (send: typeof fetch): typeof fetch => {
  const onTheirWay = new Set<Promise<unknown>>()
  return async (input, init) => {
    const [, step] = STEP.exec(urlOf(input).pathname) ?? []
    if (step === 'done' && onTheirWay.size) await Promise.race([Promise.all(onTheirWay), new Promise(resolve => setTimeout(resolve, LONGEST_MS))])
    const answer = send(input, init)
    if (step === 'mac') {
      const ended = answer.catch(() => {})
      onTheirWay.add(ended)
      void ended.then(() => onTheirWay.delete(ended))
    }
    return answer
  }
}
