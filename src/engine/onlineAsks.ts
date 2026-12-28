/** Not a position to any server. It takes the place of the one that the engine has kept, which an achat from before would ask from. */
const NOWHERE = 'achat-never-asks'

/** By its filter: nothing of the account or of any room. */
const isAboutOnline = (filter: string | null): boolean => {
  try {
    const {presence, account_data: account, room} = JSON.parse(filter ?? '') as Record<string, {types?: unknown[]; rooms?: unknown[]} | undefined>
    return presence?.types?.join() === 'm.presence' && account?.types?.length === 0 && room?.rooms?.length === 0
  } catch {
    return false
  }
}

/**
 * Every 20 seconds or so the engine asks the server's older sync who else is online, which achat doesn't show. The server takes the position in
 * such a request for the word that all before it has arrived, and deletes the messages from device to device up to there. The keys are in
 * those, and only the engine's other sync stores them. So a key that this one hasn't stored yet would be gone.
 *
 * This answers instead of the server. Anything else that asks there from a position, or waits for news and so gets one, is refused: a newer
 * engine may need the answer, and has to be looked at first (scripts/browser/fixture.mjs fails on what's logged). Without either,
 * nothing is deleted. The engine's own sync has its position under another name.
 */
export const answerOnlineAsks = (send: typeof fetch): typeof fetch => async (input, init) => {
  const {href, pathname, searchParams} = new URL(input instanceof Request ? input.url : input)
  const isOlder = /\/_matrix\/client\/(?:v\d+|r0)\/sync$/.test(pathname)
  if (!pathname.endsWith('/sync') || !(searchParams.has('since') || (isOlder && Number(searchParams.get('timeout')) > 0))) return send(input, init)
  const isKnown = isOlder && isAboutOnline(searchParams.get('filter'))
  if (!isKnown) console.error(`achat refused a sync that could lose keys: ${pathname}`)
  const answer = isKnown ? Response.json({next_batch: NOWHERE}) : Response.json({errcode: 'M_UNRECOGNIZED', error: 'achat doesn’t ask this, because it could lose keys'}, {status: 404})
  return Object.defineProperty(answer, 'url', {value: href}) // the engine crashes without an address
}
