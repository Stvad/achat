import {urlOf} from './syncBrake'

const STEP = /\/sendToDevice\/m\.key\.verification\.(mac|done)\//
const IN_ROOM = /\/rooms\/([^/]+)\/send\/m\.room\.encrypted\//
/** The engine asks for nothing new while it waits to send something, so this holds up all chats. */
const LONGEST_MS = 10_000

/** Stands between the engine and the network, because the engine sends the last two messages of a comparison of emoji by two
 *  ways that don't wait for each other. The other device drops a "done" that comes before the "mac" that confirms the emoji, and
 *  then waits for one in vain. So a "done" waits for each "mac" that is on its way. If one fails, the engine doesn't try again.
 *
 *  With somebody else, both are encrypted in the chat with them and can't be told from any other message. So everything encrypted
 *  goes out one after the other in each chat, as the engine sends a person's own messages anyway. */
export const keepVerificationOrder = (send: typeof fetch): typeof fetch => {
  /** Per chat, and one for messages between devices: ends with the last request that's on its way, or once that took too long. */
  const lines = new Map<string, Promise<unknown>>()
  return async (input, init) => {
    const {pathname} = urlOf(input)
    const [, step] = STEP.exec(pathname) ?? []
    const line = step ? 'devices' : IN_ROOM.exec(pathname)?.[1]
    if (!line) return send(input, init)
    const before = lines.get(line)
    const sendInTime = () => {
      const answer = send(input, init)
      return {answer, ended: Promise.race([answer.catch(() => {}), new Promise(resolve => setTimeout(resolve, LONGEST_MS))])}
    }
    if (step === 'done') return before ? before.then(() => send(input, init)) : send(input, init)
    const sent = before && !step ? before.then(sendInTime) : sendInTime()
    const ended = Promise.all([before, Promise.resolve(sent).then(({ended}) => ended)])
    lines.set(line, ended)
    void ended.then(() => lines.get(line) === ended && lines.delete(line))
    return (await sent).answer
  }
}
