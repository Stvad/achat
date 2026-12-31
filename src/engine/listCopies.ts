import {urlOf} from './syncBrake'

/** By address, which has the person's id in it. As the server has them, so nobody can read them without the key that the engine keeps. */
const CACHE = 'achat-list-copies'
/** Which entries of the account's data have to be there without a connection, too. */
const KEPT = /\/account_data\/(dev\.achat\.reminders)$/

/**
 * The engine keeps no copy of the encrypted entries in the account's data (`sealedData`): it asks the server each time. So this keeps what the server
 * has of some, and answers with that if there's no connection. The engine then opens it as usual.
 *
 * `tell` hears each time that an answer is such a copy, before the engine has it. It can be outdated, so nothing may be saved that was made from it.
 */
export const keepListCopies = (send: typeof fetch, tell: (type: string) => void): typeof fetch => {
  /** One after the other, or an older one could end up there. */
  let writing: Promise<unknown> = Promise.resolve()
  const keep = (address: string, read: () => Promise<string> | null) => {
    writing = writing.then(async () => {
      const [cache, text] = [await caches.open(CACHE), await read()]
      await (text === null ? cache.delete(address) : cache.put(address, new Response(text)))
    }).catch(error => console.warn('A list isn’t kept for when there’s no connection', error))
  }
  return async (input, init) => {
    const {href, origin, pathname} = urlOf(input)
    const type = KEPT.exec(pathname)?.[1]
    if (type === undefined) return send(input, init)
    const request = new Request(input, init)
    const address = origin + pathname
    if (request.method !== 'GET') {
      const saved = request.clone()
      const answer = await send(request)
      if (answer.ok) keep(address, () => saved.text())
      return answer
    }
    let answer
    try {
      answer = await send(request)
    } catch (error) {
      const copy = await caches.open(CACHE).then(cache => cache.match(address)).then(kept => kept?.text()).catch(() => undefined)
      if (copy === undefined) throw error
      tell(type)
      // The engine crashes without an address.
      return Object.defineProperty(new Response(copy, {headers: {'Content-Type': 'application/json'}}), 'url', {value: href})
    }
    if (answer.ok) {
      const kept = answer.clone()
      keep(address, () => kept.text())
    } else if (answer.status === 404) keep(address, () => null)
    return answer
  }
}

export const forgetListCopies = async (): Promise<void> => { await caches.delete(CACHE) }
