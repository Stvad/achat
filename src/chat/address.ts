import type {Address} from './api'

const PERSON = /^@[^\s:]+:[^\s/]+$/
const ALIAS = /^#[^\s:]+:[^\s/]+$/
/** Newer rooms have ids without a server. */
const ROOM_ID = /^![^\s/]+$/

const read = (id: string, messageId: string | null, via: string[]): Address | null => {
  if (PERSON.test(id)) return {kind: 'person', id}
  if (ALIAS.test(id) || ROOM_ID.test(id)) return {kind: 'room', address: id, via, messageId}
  return null
}

/** The link to a message that every Matrix app understands. `via` is a server that knows the room. */
export const messageLink = (roomId: string, eventId: string, via: string): string =>
  `https://matrix.to/#/${encodeURIComponent(roomId)}/${encodeURIComponent(eventId)}?via=${encodeURIComponent(via)}`

/** What a server can have given one. Anything else would only make everyone who sees the link ask for it. */
const MESSAGE_ID = /^\$[^\s]{1,254}$/
/** The messages, of any room, that a message's HTML links to. Not from hidden words, which showing them would give away,
 *  nor from what older apps repeat of the message that one answers. */
export const messagesLinkedIn = (html: unknown): readonly {roomId: string; eventId: string}[] => {
  if (typeof html !== 'string' || !html.includes('matrix.to/#/')) return []
  const links = [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('a[href]')].filter(link => !link.closest('[data-mx-spoiler], mx-reply'))
  return links.flatMap(link => {
    const address = addressIn(link.getAttribute('href')!)
    return address?.kind === 'room' && address.messageId !== null && MESSAGE_ID.test(address.messageId) ? [{roomId: address.address, eventId: address.messageId}] : []
  })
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
