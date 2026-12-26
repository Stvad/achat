import type {Address} from './api'

const PERSON = /^@[^\s:/]+:[^\s/]+$/
const ALIAS = /^#[^\s:]+:[^\s/]+$/
/** Newer rooms have ids without a server. */
const ROOM_ID = /^![^\s/]+$/

const read = (id: string, messageId: string | null, via: string[]): Address | null => {
  if (PERSON.test(id)) return {kind: 'person', id}
  if (ALIAS.test(id) || ROOM_ID.test(id)) return {kind: 'room', address: id, via, messageId}
  return null
}

/** The person or room that a Matrix id, a room's address or a matrix.to link stands for. */
export const addressIn = (text: string): Address | null => {
  const link = /^https:\/\/matrix\.to\/#\/([^?]*)(?:\?(.*))?$/.exec(text.trim())
  if (!link) return read(text.trim(), null, [])
  try {
    const [id, message] = link[1].split('/').map(decodeURIComponent)
    return read(id, message?.startsWith('$') ? message : null, new URLSearchParams(link[2]).getAll('via'))
  } catch {
    return null // broken percent-encoding
  }
}
