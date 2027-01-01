// The homeserver that the tests in this process use. This runs once in a process: `watched.ts` runs again for each file, and would wrap it around itself each time. All requests reach it through a file. A Mac with a firewall or a VPN looks at each new connection over the network,
// also within the Mac, and while it's busy none gets through for seconds. Nobody else is there.
import {inject} from 'vitest'
import {connectThrough, type Done} from './throughFile.ts'

const all = inject('homeservers')
export const {url: homeserver, socket} = all[Number(process.env.VITEST_POOL_ID) % all.length]!

await fetch('data:,') // makes what holds the connections
type Dispatch = (options: {headers: object}, handler: unknown) => boolean
const holders = globalThis as unknown as Record<symbol, {constructor: new (options: object) => {compose(around: (dispatch: Dispatch) => Dispatch): never}} | undefined>
const place = [2, 1].map(version => Symbol.for(`undici.globalDispatcher.${version}`)).find(one => holders[one])! // Node 26, and 24
const {host} = new URL(homeserver)
const connect = ({host: wanted}: {host: string}, done: Done) =>
  wanted === host ? connectThrough(socket, done) : done(Object.assign(new Error(`There’s no server at ${wanted}`), {code: 'ECONNREFUSED'}), null)
const FROM = {'x-forwarded-for': '127.0.0.1', 'x-forwarded-proto': 'http'} // the server wants an address, and a file has none
holders[place] = new holders[place]!.constructor({connect}).compose(dispatch => (options, handler) => dispatch({...options, headers: {...options.headers, ...FROM}}, handler))
