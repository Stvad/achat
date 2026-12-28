/** Not a position to any server. It takes the place of the one that the engine has kept, which an achat from before would ask from.
 *  Only for that request: if the engine's library itself ever used this address (its `sync_once`), it would store this as the position of
 *  messages from device to device. `keys-kept` in scripts/browser would notice. */
const NOWHERE = 'achat-never-asks'

const isOlder = (pathname: string) => /\/_matrix\/client\/(?:v\d+|r0)\/sync$/.test(pathname)

/**
 * The engine asks the server's older sync, every 20 seconds, who else is online. achat doesn't show that. The server takes the position in
 * such a request for the word that all before it has arrived, and deletes the messages from device to device up to there. The keys are in
 * those, and only the engine's other sync stores them. So a key that this one hasn't stored yet would be gone.
 *
 * This answers instead of the server, whenever there's a position, or it's meant to wait for news. What the engine asks that address just
 * once, for the names of what's in the account's data, has neither, and nothing is deleted for it.
 */
export const answerOnlineAsks = (send: typeof fetch): typeof fetch => async (input, init) => {
  const {href, pathname, searchParams} = new URL(input instanceof Request ? input.url : input)
  // In any version of it. The engine's own sync has its position elsewhere, and calls it `pos`.
  const isMeant = pathname.endsWith('/sync') && (searchParams.has('since') || (isOlder(pathname) && Number(searchParams.get('timeout')) > 0))
  if (!isMeant) return send(input, init)
  return Object.defineProperty(Response.json({next_batch: NOWHERE}), 'url', {value: href}) // the engine crashes without an address
}
