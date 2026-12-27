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
 * although it has a queue for them that waits. So this answers with what the server said last, if it can't be reached.
 */
export const rememberUploadLimit = (send: typeof fetch): typeof fetch => async (input, init) => {
  const {href, origin, pathname} = new URL(input instanceof Request ? input.url : input)
  if (!ASKS.test(pathname)) return send(input, init)
  try {
    const answer = await send(input, init)
    const limit = answer.ok ? limitIn(await answer.clone().text()) : null
    // Not a copy of the answer: that ends when the engine is done with it. And the engine doesn't wait, because storage can be slow.
    if (limit !== null) void caches.open(CACHE).then(cache => cache.put(origin, Response.json({[LIMIT]: limit}))).catch(error => console.warn('How large a file may be can’t be remembered', error))
    return answer
  } catch (error) {
    const isUnwanted = (init?.signal ?? (input instanceof Request ? input.signal : null))?.aborted
    const kept = isUnwanted ? undefined : await caches.open(CACHE).then(cache => cache.match(origin)).catch(() => undefined)
    if (!kept) throw error
    return Object.defineProperty(kept, 'url', {value: href}) // the engine crashes without an address
  }
}

export const forgetUploadLimit = async (): Promise<void> => { await caches.delete(CACHE) }
