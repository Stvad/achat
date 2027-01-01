/** What the Worker says of the conversation where Claude takes requests, instead of its id. Whoever is in there finds it among their own. A
 *  room's id is long and random, or a hash itself, so it can't be found from this, and no other room can be made to fit.
 *  Somebody who knows a room's id already can tell whether it's this one. */
export const markOfRoom = async (roomId: string): Promise<string> =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`achat asks Claude in ${roomId}`))), byte => byte.toString(16).padStart(2, '0')).join('')

/** What Claude reads of one message, in characters. The rest is cut off. A session starts with at most 65,536 (worker/claude/asking.ts),
 *  and often needs two such messages: the request, and what it answers. */
export const MOST_READ = 20_000
/** And what it says in one, also in characters. scripts/cloud-hook.mjs has the same number. */
export const MOST_SAID = 20_000
/** How long the code of an extension may be that Claude is to send back: some words have to fit beside it. The instructions
 *  of the sessions have the same number (worker/claude/task-prompt.md). */
export const MOST_CODE = 18_000
