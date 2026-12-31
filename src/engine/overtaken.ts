import {urlOf} from './syncBrake'

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const ABOUT_PEOPLE = ['device_keys', 'master_keys', 'self_signing_keys', 'user_signing_keys']
/** What an answer says about each person, the same text for the same keys. Null if it can't be read, or not to its end. */
const saidIn = async (answer: Response): Promise<ReadonlyMap<string, string> | null> => {
  const all: unknown = await answer.json().catch(() => null)
  if (!isObject(all)) return null
  const parts = ABOUT_PEOPLE.map(name => all[name]).map(part => isObject(part) ? part : {})
  const inOrder = (_: string, value: unknown) => isObject(value) ? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => a < b ? -1 : 1)) : value
  return new Map(parts.flatMap(part => Object.keys(part)).map(id => [id, JSON.stringify(parts.map(part => Object.hasOwn(part, id) ? part[id] : null), inOrder)]))
}
/** Each time, somebody's keys have to change again in between, so this is hardly ever reached. */
const TRIES = 5

/** Stands between the engine and the network, for its questions about keys, of which several can be out at once. An answer counts only if no other came since it
 *  was asked for that says something else about one of the same people. Otherwise this asks again, and gives that answer in place of the first. If asking again
 *  fails, the engine hears that its question did.
 *
 *  It asks again about all of them: before it encrypts a message, the engine asks about everybody in the room, and takes any answer for a complete one. */
export const askAgainIfOvertaken = (send: typeof fetch): typeof fetch => {
  /** For each question that's out, what the engine was told since. */
  const open = new Set<Map<string, string>>()
  return async (input, init) => {
    if (!urlOf(input).pathname.endsWith('/keys/query')) return send(input, init)
    const since = new Map<string, string>()
    open.add(since)
    try {
      let next = input
      for (let tries = 0; tries < TRIES; tries++) {
        since.clear()
        const again = next instanceof Request ? next.clone() : next // the first goes out itself: WebKit loses the signal of a copy
        const answer = await send(next, init)
        if (!answer.ok) return answer
        const said = await saidIn(answer.clone())
        if (!said) return answer
        if ([...said].every(([id, keys]) => (since.get(id) ?? keys) === keys)) {
          open.forEach(others => said.forEach((keys, id) => others.set(id, keys)))
          return answer
        }
        next = again
      }
      throw new TypeError('These keys changed again and again while they were asked for')
    } finally {
      open.delete(since)
    }
  }
}
