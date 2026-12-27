/** What became of a change to a message. */
export interface EditAnswer {
  roomId: string
  /** The message that it changes. */
  messageId: string
  /** The engine's own name for the edit. */
  transactionId: string
  /** False if the server won't ever take it. */
  accepted: boolean
}

const SENDING = /\/rooms\/([^/]+)\/send\/[^/]+\/([^/]+)$/
/** The engine tries these again by itself, the first after renewing the login. */
const isForNow = (status: number) => status >= 500 || [401, 408, 429].includes(status)

/** Not encrypted, also when the message is. */
const editedIn = async (request: Request): Promise<string | null> => {
  const body = await request.clone().json().catch(() => null) as {'m.relates_to'?: {rel_type?: unknown; event_id?: unknown} | null} | null
  const about = body?.['m.relates_to']
  return about?.rel_type === 'm.replace' && typeof about.event_id === 'string' ? about.event_id : null
}

/** Stands between the engine and the network, because the engine doesn't say whether an edit got through. One that the server
 *  refuses it goes on showing as if it had. */
export const watchEdits = (send: typeof fetch, tell: (answer: EditAnswer) => void): typeof fetch => async (input, init) => {
  const [, roomId, transactionId] = SENDING.exec(new URL(input instanceof Request ? input.url : input).pathname) ?? []
  if (!roomId || !transactionId) return send(input, init)
  const request = new Request(input, init)
  const messageId = await editedIn(request)
  const response = await send(request)
  if (messageId !== null && !isForNow(response.status)) {
    const answer = {roomId: decodeURIComponent(roomId), messageId, transactionId: decodeURIComponent(transactionId), accepted: response.ok}
    // Only once the engine has read it too. It ends the request then, which can break this off.
    void response.clone().arrayBuffer().catch(() => {}).then(() => setTimeout(tell, 0, answer))
  }
  return response
}
