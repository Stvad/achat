import type {Address} from './api'

/** Anyone can write one, and it's shown among achat's own words. So it has no gaps, not even from signs that only look empty, nothing that
 *  turns the direction around, and the length that Matrix allows. Its group is the server. */
export const PERSON_ID = /^(?=.{1,255}$)@[^\s\p{C}\p{Default_Ignorable_Code_Point}\u2800:]+:([^\s\p{C}\p{Default_Ignorable_Code_Point}\u2800/]+)$/u
export const serverOf = (personId: string): string => personId.slice(personId.indexOf(':') + 1)
const ALIAS = /^#[^\s:]+:[^\s/]+$/
/** Newer rooms have ids without a server. */
export const ROOM_ID = /^![^\s/]+$/

const read = (id: string, messageId: string | null, via: string[]): Address | null => {
  if (PERSON_ID.test(id)) return {kind: 'person', id}
  if (ALIAS.test(id) || ROOM_ID.test(id)) return {kind: 'room', address: id, via, messageId}
  return null
}

/** The link to a message that every Matrix app understands. `via` is a server that knows the room. */
export const messageLink = (roomId: string, eventId: string, via: string): string =>
  `https://matrix.to/#/${encodeURIComponent(roomId)}/${encodeURIComponent(eventId)}?via=${encodeURIComponent(via)}`

/** What a server can have given one. Anything else would only make everyone who sees the link ask for it. */
const MESSAGE_ID = /^\$[^\s]{1,254}$/
/** In a link or written out: the engine makes links of those, but not in an edit that's still on its way. */
const MESSAGE_LINK = /https:\/\/matrix\.to\/#\/[^\s"<>]+/g
/** Links in hidden words, which showing the message would give away, in what older apps repeat of the message that one
 *  answers, and what isn't a link or doesn't show. */
const WITHOUT_LINKS = '[data-mx-spoiler], mx-reply, code, pre, script, style, template'
/** The messages, of any room, that a message links to. `text` is for one without HTML. */
export const messagesLinkedIn = (html: unknown, text = ''): readonly {roomId: string; eventId: string}[] => {
  let written = typeof html === 'string' ? html : text
  if (!written.includes('matrix.to/#/')) return []
  if (typeof html === 'string') {
    const {body} = new DOMParser().parseFromString(html, 'text/html')
    body.querySelectorAll(WITHOUT_LINKS).forEach(each => each.remove())
    written = body.innerHTML
  }
  return [...written.matchAll(MESSAGE_LINK)].flatMap(([link]) => {
    const address = addressIn(link.replace(/[.,;:!?)\]}'*~]+$/, ''))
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

/** No computer has a longer one. */
const LONGEST_HOST = 253
/** The one way to write it, whoever wrote it. Null for anything but an address of the web. */
export const webAddress = (value: unknown): string | null => {
  const url = typeof value === 'string' && URL.canParse(value) ? new URL(value) : null
  return url && ['http:', 'https:'].includes(url.protocol) && url.host.length <= LONGEST_HOST ? url.href : null
}
/** Not to people and rooms, as every mention does. */
export const leadsToWeb = (address: string | null): address is string => address !== null && new URL(address).hostname !== 'matrix.to'
