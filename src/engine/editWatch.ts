interface Edit {
  roomId: string
  /** The message that it changes. */
  messageId: string
  /** The engine's own name for the edit. The same when it's sent again. */
  transactionId: string
}
/** `sending` when a request for it goes out, `refused` if the server won't ever take it. */
export type EditNews = Edit & {fate: 'sending' | 'accepted' | 'refused'}

const SENDING = /\/rooms\/([^/]+)\/send\/[^/]+\/([^/]+)$/
/** After these the engine tries again by itself (`from_status_code` in matrix-sdk), after the first with a new login. */
export const FOR_NOW = new Set([401, 408, 429, 500, 502, 503, 504, 507, 520])
/** By then the engine has worked through an answer. */
const READ_WITHIN_MS = 1000

/** The engine doesn't encode every character, so not every address can be decoded. */
export const decode = (part: string): string => {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

/** Not encrypted, also when the message is. */
const editedIn = async (request: Request): Promise<string | null> => {
  const body = await request.clone().json().catch(() => null) as {'m.relates_to'?: {rel_type?: unknown; event_id?: unknown} | null} | null
  const about = body?.['m.relates_to']
  return about?.rel_type === 'm.replace' && typeof about.event_id === 'string' ? about.event_id : null
}

/** A proxy can answer in place of the server. The engine takes that for a failure, and doesn't try again. */
export const isTaken = (text: string): boolean => {
  try {
    return typeof (JSON.parse(text) as {event_id?: unknown} | null)?.event_id === 'string'
  } catch {
    return false
  }
}

/** Stands between the engine and the network, because the engine doesn't say whether an edit got through. One that the server
 *  refuses it goes on showing as if it had. */
export const watchEdits = (send: typeof fetch, tell: (news: EditNews) => void): typeof fetch => async (input, init) => {
  const [, roomId, transactionId] = SENDING.exec(new URL(input instanceof Request ? input.url : input).pathname) ?? []
  if (!roomId || !transactionId) return send(input, init)
  const request = new Request(input, init)
  const messageId = await editedIn(request)
  if (messageId === null) return send(request)
  const edit = {roomId: decode(roomId), messageId, transactionId: decode(transactionId)}
  tell({...edit, fate: 'sending'})
  const response = await send(request)
  if (FOR_NOW.has(response.status)) return response
  // If it breaks off, so does what the engine reads, and it tries again.
  const text = await response.clone().text()
  let isTold = false
  const tellOnce = () => {
    if (!isTold) tell({...edit, fate: response.ok && isTaken(text) ? 'accepted' : 'refused'})
    isTold = true
  }
  // Whoever hears of it may ask the engine about it, which has to have read it by then. It ends the request once it has.
  request.signal.addEventListener('abort', () => setTimeout(tellOnce), {once: true})
  setTimeout(tellOnce, READ_WITHIN_MS)
  return response
}
