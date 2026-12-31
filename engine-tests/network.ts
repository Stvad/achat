// What a device's connection does to what goes over it. For the simple cases there's `phone.network.between` itself (world.ts).
import type {Phone} from './achat.ts'

export type Rule = NonNullable<Phone['network']['between']>
const letThrough: Rule = (request, send) => send(request)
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

/** Each request that `isIt` says yes to goes out only once `release` is called. `asked` is for the first of them. `rule` sees all of them before. */
export const holdBack = ({network}: Phone, isIt: (request: Request) => boolean, rule = letThrough) => {
  const [asked, released] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  network.between = async (request, send) => rule(request, async changed => {
    if (isIt(request)) {
      asked.resolve()
      await released.promise
    }
    return send(changed)
  })
  return {asked: asked.promise, release: released.resolve}
}
