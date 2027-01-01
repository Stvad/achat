import {urlOf} from './syncBrake'

const STEP = /\/sendToDevice\/m\.(key\.verification\.mac|key\.verification\.done|secret\.request)\//
/** What each waits for. */
const BEFORE: Record<string, string[]> = {
  'key.verification.mac': [],
  'key.verification.done': ['key.verification.mac'],
  'secret.request': ['key.verification.mac', 'key.verification.done'],
}
const IN_ROOM = /\/rooms\/([^/]+)\/send\/m\.room\.encrypted\//
/** For each that something waits for. The engine asks for nothing new while it waits to send something, so this holds up all chats. */
const LONGEST_MS = 10_000

/** Stands between the engine and the network, because the engine sends the last messages of a comparison of emoji, and then its requests for
 *  the account's keys, by ways that don't wait for each other. The other device drops a "done" that comes before the "mac" that confirms the
 *  emoji, and then waits for one in vain. And it drops a request that comes before the "done", because it hasn't verified this device yet. The
 *  engine asks only once, so that key would never come. So each waits for those before it that are on their way. If one fails, the engine
 *  doesn't try again.
 *
 *  With somebody else, both are encrypted in the chat with them and can't be told from any other message. So everything encrypted
 *  goes out one after the other in each chat, as the engine sends a person's own messages anyway. */
export const keepVerificationOrder = (send: typeof fetch): typeof fetch => {
  /** Per step between devices, and per chat: ends with the last request that's on its way, or once that took too long. */
  const lines = new Map<string, Promise<unknown>>()
  return async (input, init) => {
    const {pathname} = urlOf(input)
    const line = (STEP.exec(pathname) ?? IN_ROOM.exec(pathname))?.[1]
    if (!line) return send(input, init)
    const before = (BEFORE[line] ?? [line]).flatMap(each => lines.get(each) ?? [])
    const turn = before.length ? Promise.all(before) : undefined
    const answer = turn ? turn.then(() => send(input, init)) : send(input, init)
    // From its turn on, or a third could overtake the second.
    const tooLong = Promise.resolve(turn).then(() => new Promise(resolve => setTimeout(resolve, LONGEST_MS)))
    const ended = Promise.all([lines.get(line), Promise.race([answer.catch(() => {}), tooLong])])
    lines.set(line, ended)
    void ended.then(() => lines.get(line) === ended && lines.delete(line))
    return answer
  }
}
