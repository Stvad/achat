import {urlOf} from './syncBrake'

const LIST = /\/rooms\/([^/]+)\/members$/
/** Somebody comes or goes each time, so it isn't settled anyway. The next sync says the rest. */
const MOST_TRIES = 5

/**
 * Stands between the engine and the network, because the engine asks for all members of a room when it's opened, and takes that answer for the newest there is. A sync
 * can have said meanwhile that somebody came or went, and an answer from before that would undo it. Then this asks again. The engine only gets answers of the server.
 */
export const askForNewestMembers = (send: typeof fetch): typeof fetch => {
  /** How often a sync said something about a room's members, by the room. Only while its list is being asked for. */
  const said = new Map<string, number>()
  const note = async (answer: Response) => {
    const text = await answer.text()
    if (!text.includes('"m.room.member"')) return
    for (const [room, times] of said) if (text.includes(JSON.stringify(room))) said.set(room, times + 1)
  }
  const asking = new Map<string, number>()
  return async (input, init) => {
    const {pathname, searchParams} = urlOf(input)
    if (pathname.endsWith('/sync')) {
      const answer = await send(input, init)
      // Not waited for: what comes after a list is newer.
      if (answer.ok && said.size) note(answer.clone()).catch(() => {}) // it broke off, or the engine has given it up
      return answer
    }
    const [, room] = LIST.exec(pathname) ?? []
    if (!room || searchParams.size) return send(input, init)
    const roomId = decodeURIComponent(room)
    said.set(roomId, said.get(roomId) ?? 0)
    asking.set(roomId, (asking.get(roomId) ?? 0) + 1)
    try {
      for (let [next, tries] = [input, 1]; ; tries++) {
        const before = said.get(roomId)
        const again = next instanceof Request ? next.clone() : next // the first goes out itself: WebKit loses the signal of a copy
        const answer = await send(next, init)
        if (!answer.ok) return answer
        await answer.clone().arrayBuffer()
        if (said.get(roomId) === before || tries === MOST_TRIES) return answer
        next = again
      }
    } finally {
      const left = asking.get(roomId)! - 1
      if (left) asking.set(roomId, left)
      else [asking, said].forEach(all => all.delete(roomId))
    }
  }
}
