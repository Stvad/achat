/** By server. Signing out deletes it. Whoever signs in has a connection, so then the server is asked anew. */
const CACHE = 'achat-upload-limit'
const ASKS = /\/media\/(?:v\d+\/)?config$/
const LIMIT = 'm.upload.size'

/** Only a number: a network that wants people to sign in first answers with a page of its own. */
const limitIn = (text: string): number | null => {
  try {
    const said = JSON.parse(text) as {[LIMIT]?: unknown} | null
    return typeof said?.[LIMIT] === 'number' ? said[LIMIT] : null
  } catch {
    return null
  }
}

/**
 * Before the engine takes a file, it asks the server how large one may be. Without a connection it then takes none,
 * although it has a queue for them that waits. If the connection hangs, it gives up after three seconds, and what else
 * takes time counts too. So this answers at once with what the server said last, and what it says now is for the next start.
 * Unless that's here first: storage can be slow, too.
 */
export const rememberUploadLimit = (send: typeof fetch): typeof fetch => async (input, init) => {
  const {href, origin, pathname} = new URL(input instanceof Request ? input.url : input)
  if (!ASKS.test(pathname)) return send(input, init)
  const ask = async () => {
    // Not with the engine's signal, which ends the request once it has any answer: a late one is still good for the next start.
    const answer = await send(new Request(input, {...init, signal: new AbortController().signal}))
    const limit = answer.ok ? limitIn(await answer.clone().text()) : null
    // The engine doesn't wait for this, because storage can be slow.
    if (limit !== null) void caches.open(CACHE).then(cache => cache.put(origin, Response.json({[LIMIT]: limit}))).catch(error => console.warn('How large a file may be can’t be remembered', error))
    return {answer, isLimit: limit !== null}
  }
  const asking = ask()
  const fromCache = caches.open(CACHE).then(cache => cache.match(origin)).catch(() => undefined)
    // The engine crashes without an address.
    .then(async kept => (kept ? Object.defineProperty(kept, 'url', {value: href}) : (await asking).answer))
  return Promise.race([fromCache, asking.then(({answer, isLimit}) => (isLimit ? answer : fromCache), () => fromCache)])
}

export const forgetUploadLimit = async (): Promise<void> => { await caches.delete(CACHE) }
