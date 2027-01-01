import type {AskForFile} from './notYet'
import type {Borrow} from './deliveries'
import type {UploadNews} from './uploads'

/** Files that go past the Rust engine: what that takes of memory for one, it keeps for as long as achat is open, and it can't say how far it has got.
 *  They go out and come as they are. Whoever calls has encrypted them, and looks at what came. */
interface Doors {
  send: typeof fetch
  /** `fetch` that says how much has gone out, and gives up on a dead connection (uploads.ts). */
  upload: (tell: (news: UploadNews) => void) => typeof fetch
  askForFile: AskForFile
  borrow: Borrow
}
/** With nothing new for so long, the connection is dead, or the server is. */
const SILENCE_MS = 60_000

const refuse = (code: string, errcode: string | null = null, status: number | null = null): never => {
  throw new Error(JSON.stringify({code, report: {frames: [], http: {status, errcode}}}))
}
const errcodeOf = async (answer: Response): Promise<string | null> => {
  const {errcode} = await answer.json().catch(() => null) as {errcode?: unknown} | null ?? {}
  return typeof errcode === 'string' ? errcode : null
}

/** The browser's storage can hang. */
const LOGIN_MS = 20_000
const inTime = <T>(work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<never>((_, reject) => { timer = setTimeout(reject, LOGIN_MS, new Error('The login couldn’t be read in time')) })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

export const createLargeFiles = ({send, upload, askForFile, borrow}: Doors) => {
  const login = async () => {
    const found = await inTime(borrow())
    return found.why === undefined ? {server: found.homeserver, headers: {authorization: `Bearer ${found.token}`}} : refuse('unavailable')
  }
  return {
    /** Takes in no more than `most` bytes, whatever the server sends. */
    get: async (address: string, most: number, tell: (bytes: number) => void, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> => {
      const {server, headers} = await login()
      const over = new AbortController()
      const end = () => over.abort()
      let timer = setTimeout(end, SILENCE_MS)
      signal.addEventListener('abort', end)
      if (signal.aborted) end()
      try {
        const answer = await askForFile(send, `${server}/_matrix/client/v1/media/download/${address.slice('mxc://'.length)}`, {headers, signal: over.signal})
        if (!answer.ok) {
          const errcode = await errcodeOf(answer)
          return refuse(errcode === 'M_NOT_FOUND' || errcode === 'M_NOT_YET_UPLOADED' ? 'media_not_found' : 'unavailable', errcode, answer.status)
        }
        const pieces: Uint8Array<ArrayBuffer>[] = []
        let size = 0
        const reader = answer.body!.getReader()
        for (;;) {
          const {done, value} = await reader.read()
          if (done) break
          size += value.length
          if (size > most) return refuse('too_large')
          pieces.push(value)
          clearTimeout(timer)
          timer = setTimeout(end, SILENCE_MS)
          tell(size)
        }
        const all = new Uint8Array(size)
        pieces.reduce((at, piece) => (all.set(piece, at), at + piece.length), 0)
        return all
      } finally {
        clearTimeout(timer)
        signal.removeEventListener('abort', end)
        end()
      }
    },
    /** Gives the address. */
    put: async (bytes: Uint8Array<ArrayBuffer>, tell: (bytes: number) => void, signal: AbortSignal): Promise<string> => {
      const {server, headers} = await login()
      const answer = await upload(({sent}) => tell(sent))(`${server}/_matrix/media/v3/upload`, {method: 'POST', headers: {...headers, 'content-type': 'application/octet-stream'}, body: bytes, signal})
      if (!answer.ok) return refuse('unavailable', await errcodeOf(answer), answer.status)
      const {content_uri: address} = await answer.json() as {content_uri?: unknown}
      return typeof address === 'string' ? address : refuse('unavailable')
    },
  }
}
