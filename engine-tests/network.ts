// What a device's connection does to what goes over it. For the simple cases there's `phone.network.between` itself (world.ts).
import type {Phone} from './achat.ts'

export type Rule = NonNullable<Phone['network']['between']>
const letThrough: Rule = (request, send) => send(request)
/** What sends a message, an edit or a reaction. */
export const isSend = ({method, url}: Request) => method === 'PUT' && /\/send\//.test(url)
/** What puts a file on the server the usual way: before its message. */
export const isUpload = ({method, url}: Request) => method === 'POST' && /\/media\/.*\/upload/.test(url)
/** What a server answers that says no, or not now. */
export const refusal = (status: number, errcode: string, more: {error?: string; retry_after_ms?: number} = {}) => Response.json({errcode, error: 'No', ...more}, {status})
const isSync = ({url}: Request) => new URL(url).pathname.endsWith('/sync')

/** From now on nothing comes by itself, though all else works, until the returned function is called. `rule` sees the rest, and stays. */
export const deafen = ({network}: Phone, rule = letThrough) => {
  const {promise, resolve} = Promise.withResolvers<void>()
  network.between = async (request, send) => {
    if (!isSync(request)) return rule(request, send)
    await promise
    return send(request)
  }
  // Ends the one that waits at the server.
  network.setOnline(false)
  network.setOnline(true)
  return () => {
    network.between = rule
    resolve()
  }
}

/** Requests that `isHeld` names wait until the returned function is called. `then` is what becomes of them after that. `asked` is for the first of them, and `count` says how
 *  many there were. `rule` sees all requests before. */
export const hold = ({network}: Phone, isHeld: (request: Request) => boolean, {then = letThrough, rule = letThrough}: {then?: Rule; rule?: Rule} = {}) => {
  const [asked, released] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  let count = 0
  network.between = async (request, send) => rule(request, async changed => {
    if (!isHeld(request)) return send(changed)
    count++
    asked.resolve()
    await released.promise
    return then(changed, send)
  })
  return Object.assign(() => released.resolve(), {asked: asked.promise, count: () => count})
}
