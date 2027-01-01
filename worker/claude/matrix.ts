// The few requests Claude's Matrix account makes. The room isn't encrypted, so they are plain ones.
import {keepRules} from '../../shared/pushrules'

export type Fields = Record<string, unknown>
export const fields = (value: unknown): Fields => (typeof value === 'object' && value !== null ? value as Fields : {})

export interface MatrixEvent {
  id: string
  sender: string
  type: string
  /** As it reads now, after any edits. */
  content: Fields
  sentAt: number
  editedAt: number | null
  /** As it was sent. */
  original: Fields
}

/** Trying again won't help. */
export class Refusal extends Error {}

export interface Matrix {
  /** Has the homeserver push what we need from the room, if it doesn't yet. */
  keepRules(): Promise<void>
  invitedBy(person: string, inviter: string, at: number): Promise<boolean>
  /** Null when Claude can't see such an event, or it was deleted. */
  event(id: string): Promise<MatrixEvent | null>
  /** The id of a person's first edit of a message, in the order in which the homeserver got them. */
  firstEdit(id: string, by: string): Promise<string | null>
  /** A page of messages and reactions, the newest first, and where the next older one begins: null at the
   *  beginning of the room. Deleted ones have no content, and an edit is there as well as what it changed. */
  messages(from: string | null): Promise<{events: MatrixEvent[]; older: string | null}>
  /** The messages right before one, the latest first, edits and deleted ones as in `messages`. */
  before(id: string): Promise<MatrixEvent[]>
  /** Repeating a `txn` within a day sends nothing new and returns the first message's id. */
  send(txn: string, content: Fields): Promise<string>
  /** Does nothing if we have put it there already. */
  react(txn: string, id: string, key: string, more?: Fields): Promise<void>
  /** The newest 500 reactions to a message, without those taken back. */
  reactions(id: string): Promise<MatrixEvent[]>
  /** Deletes something that we sent. */
  takeBack(id: string): Promise<void>
  /** `size` is for a file that's still arriving: the homeserver has to know it before. */
  upload(file: Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array>, type: string, size?: number): Promise<string>
  /** The file at an `mxc://` address, as it arrives. Null if it's gone. Throws if it says that it has more than `most` bytes. */
  download(url: string, most?: number): Promise<ReadableStream | null>
}

export class TooLarge extends Refusal {}

/** Cloudflare's. Without it, a file that's still arriving goes out without its length. */
declare const FixedLengthStream: new (size: number) => TransformStream<Uint8Array, Uint8Array>

const TIMEOUT = 20_000
/** One of 50 MB takes some seconds, or minutes if somebody's own homeserver is slow. */
const FILE_TIMEOUT = 5 * 60_000
const PAGE = '100'
/** Each is one of the requests that Cloudflare lets us make. */
const REACTION_PAGES = 5

const parseEvent = ({event_id: id, sender, type, origin_server_ts: sentAt, content, unsigned}: Fields): MatrixEvent | null => {
  if (typeof id !== 'string' || typeof sender !== 'string' || typeof type !== 'string' || typeof sentAt !== 'number') return null
  const original = fields(content)
  // The server sends the first version, with the last edit beside it. People see only the latter.
  const edit = fields(fields(fields(unsigned)['m.relations'])['m.replace'])
  const {'m.new_content': edited} = fields(edit.content)
  return {id, sender, type, sentAt, original, editedAt: edited ? Number(edit.origin_server_ts) || sentAt : null, content: edited ? {...fields(edited), 'm.relates_to': original['m.relates_to']} : original}
}

export const connectMatrix = (homeserver: string, room: string, token: string): Matrix => {
  const call = async (method: string, path: string, body?: BodyInit, type = 'application/json', timeout = TIMEOUT) => {
    const response = await fetch(`${homeserver}/_matrix/${path}`, {
      method, body, headers: {Authorization: `Bearer ${token}`, ...(body && {'Content-Type': type})}, signal: AbortSignal.timeout(timeout),
    })
    return {response, answer: fields(await response.json().catch(() => null))}
  }
  const failure = (what: string, status: number, {errcode}: Fields) => new (status >= 400 && status < 500 && status !== 429 ? Refusal : Error)(`The homeserver wouldn’t ${what}: ${status} ${String(errcode)}`)
  const inRoom = `client/v3/rooms/${encodeURIComponent(room)}`

  const put = async (type: string, txn: string, content: Fields) => {
    const {response, answer} = await call('PUT', `${inRoom}/send/${type}/${encodeURIComponent(txn)}`, JSON.stringify(content))
    if (!response.ok || typeof answer.event_id !== 'string') throw failure('take a message', response.status, answer)
    return answer.event_id
  }

  const rawEvent = async (id: string) => {
    const {response, answer} = await call('GET', `${inRoom}/event/${encodeURIComponent(id)}`)
    if (response.status === 404 || response.status === 403) return null
    if (!response.ok) throw failure('show an event', response.status, answer)
    return answer.event_id === id ? answer : null
  }

  return {
    keepRules: () => keepRules(async (method, path, body) => {
      const {response, answer} = await call(method, `client/v3/${path}`, body && JSON.stringify(body))
      return response.ok ? answer : Promise.reject(failure('let us at the push rules', response.status, answer))
    }, room),
    invitedBy: async (person, inviter, at) => {
      const {response, answer} = await call('GET', `${inRoom}/members?membership=join`)
      if (!response.ok) throw failure('list members', response.status, answer)
      const members: unknown[] = Array.isArray(answer.chunk) ? answer.chunk : []
      let current = members.map(fields).find(event => event.state_key === person)
      // Profile updates are joins too. Only the first join dates this stay.
      while (current?.type === 'm.room.member' && current.state_key === person && fields(current.content).membership === 'join') {
        const previous = fields(current.unsigned).replaces_state
        if (typeof previous !== 'string') return false
        const prior = await rawEvent(previous)
        if (!prior || prior.type !== 'm.room.member' || prior.state_key !== person) return false
        if (fields(prior.content).membership === 'invite')
          return prior.sender === inviter && typeof current.origin_server_ts === 'number' && current.origin_server_ts <= at
        current = prior
      }
      return false
    },
    event: async id => {
      const event = await rawEvent(id)
      return event && parseEvent(event)
    },
    firstEdit: async (id, by) => {
      const {response, answer} = await call('GET', `client/v1/rooms/${encodeURIComponent(room)}/relations/${encodeURIComponent(id)}/m.replace?dir=f&limit=${PAGE}`)
      if (!response.ok || !Array.isArray(answer.chunk)) throw failure('show the edits of a message', response.status, answer)
      const first = answer.chunk.map(fields).find(({sender}) => sender === by) // anyone can send one, but it doesn't show
      return typeof first?.event_id === 'string' ? first.event_id : null
    },
    messages: async from => {
      const query = new URLSearchParams({dir: 'b', limit: PAGE, filter: JSON.stringify({types: ['m.room.message', 'm.reaction']}), ...(from && {from})})
      const {response, answer} = await call('GET', `${inRoom}/messages?${query}`)
      if (!response.ok || !Array.isArray(answer.chunk)) throw failure('show the room', response.status, answer)
      return {
        events: answer.chunk.map(event => parseEvent(fields(event))).filter(event => event !== null),
        older: typeof answer.end === 'string' ? answer.end : null,
      }
    },
    before: async id => {
      const query = new URLSearchParams({limit: PAGE, filter: JSON.stringify({types: ['m.room.message']})}) // half of them before it
      const {response, answer} = await call('GET', `${inRoom}/context/${encodeURIComponent(id)}?${query}`)
      if (!response.ok || !Array.isArray(answer.events_before)) throw failure('show what came before a message', response.status, answer)
      return answer.events_before.map(event => parseEvent(fields(event))).filter(event => event !== null)
    },
    send: (txn, content) => put('m.room.message', txn, content),
    react: async (txn, id, key, more = {}) => {
      const {response, answer} = await call('PUT', `${inRoom}/send/m.reaction/${encodeURIComponent(txn)}`, JSON.stringify({...more, 'm.relates_to': {rel_type: 'm.annotation', event_id: id, key}}))
      // It forgets each `txn` after a day.
      if (!response.ok && answer.errcode !== 'M_DUPLICATE_ANNOTATION') throw failure('take a reaction', response.status, answer)
    },
    reactions: async id => {
      const all: unknown[] = []
      for (let page = 0, from: unknown = ''; page < REACTION_PAGES && typeof from === 'string'; page++) {
        const query = new URLSearchParams({limit: PAGE, ...(from && {from})})
        const {response, answer} = await call('GET', `client/v1/rooms/${encodeURIComponent(room)}/relations/${encodeURIComponent(id)}/m.annotation/m.reaction?${query}`)
        if (!response.ok || !Array.isArray(answer.chunk)) throw failure('show the reactions to a message', response.status, answer)
        all.push(...answer.chunk as unknown[])
        from = answer.next_batch
      }
      return all.map(event => parseEvent(fields(event))).filter(event => event?.type === 'm.reaction' && fields(event.content['m.relates_to']).event_id === id) as MatrixEvent[]
    },
    takeBack: async id => {
      const {response, answer} = await call('PUT', `${inRoom}/redact/${encodeURIComponent(id)}/${encodeURIComponent(`claude-back-${id}`)}`, '{}')
      if (!response.ok) throw failure('delete a reaction', response.status, answer)
    },
    upload: async (file, type, size) => {
      const {response, answer} = await call('POST', 'media/v3/upload', file instanceof ReadableStream ? file.pipeThrough(new FixedLengthStream(size!)) : file, type, FILE_TIMEOUT)
      if (response.status === 413) throw new TooLarge('The homeserver takes no file that large')
      if (!response.ok || typeof answer.content_uri !== 'string') throw failure('take a file', response.status, answer)
      return answer.content_uri
    },
    download: async (url, most = Infinity) => {
      const response = await fetch(`${homeserver}/_matrix/client/v1/media/download/${url.slice('mxc://'.length)}`,
        {headers: {Authorization: `Bearer ${token}`}, signal: AbortSignal.timeout(FILE_TIMEOUT)})
      if (response.status === 404) return null
      if (!response.ok) throw failure('give a file', response.status, {})
      if (Number(response.headers.get('content-length')) > most) {
        await response.body?.cancel()
        throw new Error('A file is too large')
      }
      return response.body
    },
  }
}
