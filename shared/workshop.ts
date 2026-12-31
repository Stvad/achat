/** What the Worker says of the conversation where Claude takes requests, instead of its id. Whoever is in there finds it among their own. A
 *  room's id is long and random, or a hash itself, so it can't be found from this, and no other room can be made to fit.
 *  Somebody who knows a room's id already can tell whether it's this one. */
export const markOfRoom = async (roomId: string): Promise<string> =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`achat asks Claude in ${roomId}`))), byte => byte.toString(16).padStart(2, '0')).join('')

/** What Claude reads of one message, in characters. The rest is cut off. */
export const MOST_READ = 8000
/** Of an extension that Claude writes, so that it fits into one message (worker/claude/task-prompt.md). */
export const MOST_CODE = 5000
