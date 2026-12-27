import {decode, FOR_NOW, isTaken} from './editWatch'

const DELETING = /\/rooms\/[^/]+\/redact\/([^/]+)\/[^/]+$/

/** Stands between the engine and the network, because the engine doesn't say when the server wouldn't delete something. `tell` gets
 *  the server's id of that. */
export const watchDeletions = (send: typeof fetch, tell: (eventId: string) => void): typeof fetch => async (input, init) => {
  const [, eventId] = DELETING.exec(new URL(input instanceof Request ? input.url : input).pathname) ?? []
  const response = await send(input, init)
  if (!eventId || FOR_NOW.has(response.status)) return response
  const text = await response.clone().text()
  if (!response.ok || !isTaken(text)) tell(decode(eventId))
  return response
}
