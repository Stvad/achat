// The few requests Claude's Matrix account makes. The room isn't encrypted, so they are plain ones.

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
}

export interface Matrix {
  /** Null when Claude can't see such an event, or it was deleted. */
  event(id: string): Promise<MatrixEvent | null>
  /** A page of messages and reactions, the newest first, and where the next older one begins: null at the
   *  beginning of the room. Deleted ones have no content, and an edit is there as well as what it changed. */
  messages(from: string | null): Promise<{events: MatrixEvent[]; older: string | null}>
  /** Repeating a `txn` within a day sends nothing new and returns the first message's id. */
  send(txn: string, content: Fields): Promise<string>
  react(txn: string, id: string, key: string): Promise<void>
  upload(file: Uint8Array<ArrayBuffer>, type: string): Promise<string>
}

const TIMEOUT = 20_000
const PAGE = '100'

const parseEvent = ({event_id: id, sender, type, origin_server_ts: sentAt, content, unsigned}: Fields): MatrixEvent | null => {
  if (typeof id !== 'string' || typeof sender !== 'string' || typeof type !== 'string' || typeof sentAt !== 'number') return null
  const original = fields(content)
  // The server sends the first version, with the last edit beside it. People see only the latter.
  const edit = fields(fields(fields(unsigned)['m.relations'])['m.replace'])
  const {'m.new_content': edited} = fields(edit.content)
  return {id, sender, type, sentAt, editedAt: edited ? Number(edit.origin_server_ts) || sentAt : null, content: edited ? {...fields(edited), 'm.relates_to': original['m.relates_to']} : original}
}

export const connectMatrix = (homeserver: string, room: string, token: string): Matrix => {
  const call = async (method: string, path: string, body?: BodyInit, type = 'application/json') => {
    const response = await fetch(`${homeserver}/_matrix/${path}`, {
      method, body, headers: {Authorization: `Bearer ${token}`, ...(body && {'Content-Type': type})}, signal: AbortSignal.timeout(TIMEOUT),
    })
    return {response, answer: fields(await response.json().catch(() => null))}
  }
  const failure = (what: string, status: number, {errcode}: Fields) => new Error(`The homeserver wouldn’t ${what}: ${status} ${String(errcode)}`)
  const inRoom = `client/v3/rooms/${encodeURIComponent(room)}`

  const put = async (type: string, txn: string, content: Fields) => {
    const {response, answer} = await call('PUT', `${inRoom}/send/${type}/${encodeURIComponent(txn)}`, JSON.stringify(content))
    if (!response.ok || typeof answer.event_id !== 'string') throw failure('take a message', response.status, answer)
    return answer.event_id
  }

  return {
    event: async id => {
      const {response, answer} = await call('GET', `${inRoom}/event/${encodeURIComponent(id)}`)
      if (response.status === 404 || response.status === 403) return null
      if (!response.ok) throw failure('show a message', response.status, answer)
      const event = parseEvent(answer)
      return event?.id === id ? event : null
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
    send: (txn, content) => put('m.room.message', txn, content),
    react: async (txn, id, key) => void await put('m.reaction', txn, {'m.relates_to': {rel_type: 'm.annotation', event_id: id, key}}),
    upload: async (file, type) => {
      const {response, answer} = await call('POST', 'media/v3/upload', file, type)
      if (!response.ok || typeof answer.content_uri !== 'string') throw failure('take a picture', response.status, answer)
      return answer.content_uri
    },
  }
}
