/** What the Worker says of the conversation where Claude takes requests, instead of its id. Whoever is in there finds it among their own. A
 *  room's id is long and random, or a hash itself, so for anybody else this leads nowhere, and no other room can be made to fit. */
export const markOfRoom = async (roomId: string): Promise<string> =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`achat asks Claude in ${roomId}`))), byte => byte.toString(16).padStart(2, '0')).join('')
