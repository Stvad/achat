// A connection to a server on this computer through a file, not over the network.
import {createConnection, type Socket} from 'node:net'

export type Done = (error: Error | null, socket: Socket | null) => void
/** What the system says when a server has no place left for somebody who waits to be let in: macOS, and Linux. Over the network, it would knock again by itself. */
const NO_PLACE = ['ECONNREFUSED', 'EAGAIN']
const LET_IN_WITHIN_MS = 60_000

export const connectThrough = (path: string, done: Done, until = Date.now() + LET_IN_WITHIN_MS): void => {
  const socket = createConnection(path)
  const fail = (error: NodeJS.ErrnoException) => {
    if (NO_PLACE.includes(error.code!) && Date.now() < until) setTimeout(connectThrough, 50, path, done, until)
    else done(error, null)
  }
  socket.once('error', fail).once('connect', () => {
    socket.off('error', fail)
    done(null, socket)
  })
}
