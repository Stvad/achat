import {decode} from './editWatch'
import {urlOf} from './syncBrake'

const LIST = /\/rooms\/([^/]+)\/members$/
const MOST_TRIES = 5

type Rooms = Record<string, {limited?: unknown; timeline?: unknown; required_state?: unknown} | undefined>
/** A sync that left something out may have left out that somebody came or went. */
const isAboutMembers = (room: Rooms[string]) => !!room && (room.limited === true || JSON.stringify([room.timeline, room.required_state]).includes('"m.room.member"'))

/**
 * Stands between the engine and the network, because the engine asks for all members of a room when it's opened, and takes that answer for the newest there is. A sync
 * can have said meanwhile that somebody came or went, and an answer from before that would undo it. Then this asks again. The engine only gets answers of the server.
 *
 * What's left: a sync that comes in the moment in which the engine is taking a list in.
 */
export const askForNewestMembers = (send: typeof fetch): typeof fetch => {
  const onTheirWay = new Set<{roomId: string; isOld: boolean}>()
  const note = async (sync: Response) => {
    const {rooms} = await sync.json() as {rooms?: Rooms}
    for (const list of onTheirWay) if (isAboutMembers(rooms?.[list.roomId])) list.isOld = true
  }
  return async (input, init) => {
    const {pathname} = urlOf(input)
    if (pathname.endsWith('/sync')) {
      const answer = await send(input, init)
      // Not waited for: what comes after a list is newer.
      if (answer.ok && onTheirWay.size) note(answer.clone()).catch(() => {}) // it broke off, or the engine has given it up
      return answer
    }
    const [, room] = LIST.exec(pathname) ?? []
    if (!room) return send(input, init)
    for (let tries = 0; tries < MOST_TRIES; tries++) {
      const list = {roomId: decode(room), isOld: false}
      onTheirWay.add(list)
      try {
        const answer = await send(input, init) // never a copy: WebKit loses its signal
        if (!answer.ok) return answer
        await answer.clone().arrayBuffer()
        if (!list.isOld) return answer
      } finally {
        onTheirWay.delete(list)
      }
    }
    throw new TypeError('The members of this room changed each time the server was asked for them') // like a lost connection: the engine asks again when it needs them
  }
}
