import {urlOf} from './syncBrake'

const CONFIRMS = 'key.verification.mac'
const ENDS = 'key.verification.done'
const ASKS = 'secret.request'
const STEP = /\/sendToDevice\/m\.(key\.verification\.mac|key\.verification\.done|secret\.request)\//
const IN_ROOM = /\/rooms\/([^/]+)\/send\/m\.room\.encrypted\//
/** For each that something waits for. The engine asks for nothing new while it waits to send something, so this holds up all chats. */
const LONGEST_MS = 10_000
const tooLong = () => new Promise<void>(resolve => setTimeout(resolve, LONGEST_MS))

/** Stands between the engine and the network, because the engine sends the last messages of a comparison of emoji, and then its requests for
 *  the account's keys, by ways that don't wait for each other. The other device drops a "done" that comes before the "mac" that confirms the
 *  emoji, and then waits for one in vain. So a "done" waits for each "mac" that is on its way. If one fails, the engine doesn't try again.
 *
 *  The other device also drops a request for a key that comes before the "done", because it hasn't verified this device yet. The engine asks
 *  only once, so that key would never come. So a request waits for the "done". After a "mac" that's due, also if the engine hasn't begun it:
 *  that waits for the answer to the "mac", and the requests don't.
 *
 *  With somebody else, both are encrypted in the chat with them and can't be told from any other message. So everything encrypted
 *  goes out one after the other in each chat, as the engine sends a person's own messages anyway. */
export const keepVerificationOrder = (send: typeof fetch): typeof fetch => {
  /** Per step between devices, and per chat: ends with the last request that's on its way, or once that took too long. */
  const lines = new Map<string, Promise<unknown>>()
  /** Ends when a "done" has begun after the last "mac", or probably never will. */
  let due: Promise<void> | undefined
  const waiting = new Set<() => void>()
  return async (input, init) => {
    const {pathname} = urlOf(input)
    const line = (STEP.exec(pathname) ?? IN_ROOM.exec(pathname))?.[1]
    if (!line) return send(input, init)
    if (line === ASKS) {
      await due
      await lines.get(ENDS)
      return send(input, init)
    }
    const turn = line === CONFIRMS ? undefined : lines.get(line === ENDS ? CONFIRMS : line)
    const answer = turn ? turn.then(() => send(input, init)) : send(input, init)
    // From its turn on, or a third could overtake the second.
    const ended = Promise.all([lines.get(line), Promise.race([answer.catch(() => {}), Promise.resolve(turn).then(tooLong)])])
    lines.set(line, ended)
    void ended.then(() => lines.get(line) === ended && lines.delete(line))
    if (line === CONFIRMS) due = Promise.race([new Promise<void>(resolve => waiting.add(resolve)), tooLong()])
    if (line === ENDS) {
      waiting.forEach(goOn => goOn())
      waiting.clear()
    }
    return answer
  }
}
