// Around each test: what happened in it is noted, for when it fails.
import {createConnection, type Socket} from 'node:net'
import {aroundEach, inject, onTestFailed} from 'vitest'
import {startTimeline} from './shared.ts'

aroundEach(async (run, {task}) => {
  const timeline = startTimeline()
  onTestFailed(() => console.error(`What happened in “${task.name}”, by seconds:\n${timeline.read()}`))
  await timeline.during(run)
})

// All requests reach the homeserver through a file. A Mac with a firewall or a VPN looks at each new connection over the network, also within the Mac, and while it's
// busy none gets through for seconds. Nobody else is there.
await fetch('data:,') // makes what holds the connections
const place = Symbol.for('undici.globalDispatcher.2')
type Dispatch = (options: {headers: object}, handler: unknown) => boolean
const all = globalThis as unknown as Record<symbol, {constructor: new (options: object) => {compose(around: (dispatch: Dispatch) => Dispatch): never}} | undefined>
const [{host}, path] = [new URL(inject('homeserver')), inject('socket')]
const connect = ({host: wanted}: {host: string}, done: (error: Error | null, socket: Socket | null) => void) => {
  if (wanted !== host) return done(Object.assign(new Error(`There’s no server at ${wanted}`), {code: 'ECONNREFUSED'}), null)
  const socket = createConnection(path)
  const fail = (error: Error) => done(error, null)
  socket.once('error', fail).once('connect', () => {
    socket.off('error', fail)
    done(null, socket)
  })
}
const FROM = {'x-forwarded-for': '127.0.0.1', 'x-forwarded-proto': 'http'} // the server wants an address, and a file has none
all[place] = new all[place]!.constructor({connect}).compose(dispatch => (options, handler) => dispatch({...options, headers: {...options.headers, ...FROM}}, handler))
