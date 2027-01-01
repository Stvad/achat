import {urlOf} from './syncBrake'

/** By address, which has the person's id in it. As the server has them, so nobody can read them without the key that the engine keeps. */
const CACHE = 'achat-list-copies'
/** Which entries of the account's data have to be there without a connection, too. */
const KEPT = /\/account_data\/(dev\.achat\.reminders)$/

/** How long the server may take before the copy will do. Less than whoever asked waits (`ANSWER_MS` in src/chat/sealed.ts). */
const PATIENCE_MS = 12_000

/** A network that wants people to sign in first answers with a page of its own, and a proxy can say that something isn't there. */
export const jsonIn = (text: string): {errcode?: unknown} | null => {
  try {
    const said: unknown = JSON.parse(text)
    return typeof said === 'object' ? said : null
  } catch {
    return null
  }
}

/**
 * The engine keeps no copy of the encrypted entries in the account's data (`sealedData`): it asks the server each time. So this keeps what the server
 * has of some, and answers with that if there's no connection. The engine then opens it as usual.
 *
 * `tell` hears each time that an answer is such a copy, before the engine has it. It can be outdated, so nothing may be saved that was made from it.
 */
export const keepListCopies = (send: typeof fetch, tell: (type: string) => void): typeof fetch => {
  /** One after the other, or an older one could end up there. */
  let writing: Promise<unknown> = Promise.resolve()
  const keep = (address: string, text: string | null) => {
    writing = writing.then(async () => {
      const cache = await caches.open(CACHE)
      await (text === null ? cache.delete(address) : cache.put(address, new Response(text)))
    }).catch(error => console.warn('A list isn’t kept for when there’s no connection', error))
  }
  /** How often something was saved: what was asked for before that is older. */
  let saves = 0
  const save = async (request: Request, address: string) => {
    const saved = request.clone()
    const answer = await send(request)
    if (answer.ok) {
      saves++
      keep(address, await saved.text())
    }
    return answer
  }
  const load = async (request: Request, address: string) => {
    const before = saves
    const answer = await send(request)
    const note = async (text: string) => {
      const said = jsonIn(text)
      if (!said || before !== saves) return
      if (answer.ok) keep(address, text)
      else if (said.errcode === 'M_NOT_FOUND') keep(address, null)
    }
    void answer.clone().text().then(note).catch(() => {}) // it broke off
    return answer
  }
  return async (input, init) => {
    const {href, origin, pathname} = urlOf(input)
    const type = KEPT.exec(pathname)?.[1]
    if (type === undefined) return send(input, init)
    const [request, address] = [new Request(input, init), origin + pathname]
    if (request.method !== 'GET') return save(request, address)
    const copy = caches.open(CACHE).then(cache => cache.match(address)).then(kept => kept?.text()).catch(() => undefined)
    const answer = load(request, address)
    const late = new Promise<null>(resolve => { setTimeout(resolve, PATIENCE_MS, null) })
    const inTime = await Promise.race([answer.catch(() => null), late])
    if (inTime) return inTime
    const text = request.signal.aborted ? undefined : await copy
    if (text === undefined) return answer
    tell(type)
    // The engine crashes without an address.
    return Object.defineProperty(new Response(text, {headers: {'Content-Type': 'application/json'}}), 'url', {value: href})
  }
}

export const forgetListCopies = async (): Promise<void> => { await caches.delete(CACHE) }
