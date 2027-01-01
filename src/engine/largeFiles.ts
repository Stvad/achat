import type {AskForFile} from './notYet'
import {inTime, type Borrow, type IsDelivered} from './deliveries'
import {TELL_EVERY_MS, type UploadNews} from './uploads'

/** Files that go past the Rust engine: what that takes of memory for one, it keeps for as long as achat is open, and it can't say how far it has got.
 *  They go out and come as they are. Whoever calls has encrypted them, and looks at what came. */
interface Doors {
  send: typeof fetch
  /** `fetch` that says how much has gone out, and gives up on a dead connection (uploads.ts). */
  upload: (tell: (news: UploadNews) => void) => typeof fetch
  askForFile: AskForFile
  isDelivered: IsDelivered
  borrow: Borrow
}
/** With nothing new for so long, the connection is dead, or the server is. */
const SILENCE_MS = 60_000
const [RENEWED_MS, LOOK_MS] = [40_000, 1000]

const refuse = (code: string, errcode: string | null = null, status: number | null = null): never => {
  throw new Error(JSON.stringify({code, report: {frames: [], http: {status, errcode}}}))
}
const errcodeOf = async (answer: Response): Promise<string | null> => {
  const {errcode} = await answer.json().catch(() => null) as {errcode?: unknown} | null ?? {}
  return typeof errcode === 'string' ? errcode : null
}

const addressOf = (server: string, address: string) => `${server}/_matrix/client/v1/media/download/${address.slice('mxc://'.length)}`

export const createLargeFiles = ({send, upload, askForFile, isDelivered, borrow}: Doors) => {
  const login = async () => {
    const found = await inTime(borrow())
    return found.why === undefined ? {server: found.homeserver, authorization: `Bearer ${found.token}`, home: found.userId.slice(found.userId.indexOf(':') + 1)} : refuse('unavailable')
  }
  /** Only the engine renews the login, and it does so with its next request. So when it has run out, this waits for that, and asks once more. */
  const withLogin = async (act: (login: {server: string; authorization: string; home: string}) => Promise<Response>, {signal}: AbortController): Promise<Response> => {
    const first = await login()
    const answer = await act(first)
    if (answer.status !== 401) return answer
    for (let looks = 0; looks < RENEWED_MS / LOOK_MS && !signal.aborted; looks++) {
      const now = await login()
      if (now.authorization !== first.authorization) return act(now)
      await new Promise(resolve => setTimeout(resolve, LOOK_MS))
    }
    return answer
  }
  return {
    /** Takes in no more than `most` bytes, whatever the server sends. */
    get: async (address: string, most: number, tell: (bytes: number) => void, over: AbortController): Promise<Uint8Array<ArrayBuffer>> => {
      const end = () => over.abort()
      let timer = setTimeout(end, SILENCE_MS)
      try {
        const answer = await withLogin(({server, authorization, home}) => askForFile(send, addressOf(server, address), {headers: {authorization}, signal: over.signal}, async () => address.startsWith(`mxc://${home}/`)), over)
        if (!answer.ok) {
          const errcode = await errcodeOf(answer)
          return refuse(errcode === 'M_NOT_FOUND' || errcode === 'M_NOT_YET_UPLOADED' ? 'media_not_found' : 'unavailable', errcode, answer.status)
        }
        const all = new Uint8Array(most)
        let [size, toldAt] = [0, -Infinity]
        const reader = answer.body!.getReader()
        for (;;) {
          const {done, value} = await reader.read()
          if (done) return all.subarray(0, size)
          if (size + value.length > most) return refuse('too_large')
          all.set(value, size)
          size += value.length
          clearTimeout(timer)
          timer = setTimeout(end, SILENCE_MS)
          if (performance.now() - toldAt < TELL_EVERY_MS) continue
          toldAt = performance.now()
          tell(size)
        }
      } finally {
        clearTimeout(timer)
        end()
      }
    },
    /** Gives the address. */
    put: async (bytes: Uint8Array<ArrayBuffer>, tell: (bytes: number) => void, over: AbortController): Promise<string> => {
      const answer = await withLogin(({server, authorization}) => upload(({sent}) => tell(sent))(`${server}/_matrix/media/v3/upload`, {method: 'POST', headers: {authorization, 'content-type': 'application/octet-stream'}, body: bytes, signal: over.signal}), over)
      if (!answer.ok) return refuse('unavailable', await errcodeOf(answer), answer.status)
      const {content_uri: address} = await answer.json() as {content_uri?: unknown}
      return typeof address === 'string' ? address : refuse('unavailable')
    },
    /** Null if that can't be found out. The engine would answer from what it has kept. Synapse counts this as a use, and first deletes what nobody has used for long. */
    has: async (address: string): Promise<boolean | null> => {
      const found = await login().catch(() => null)
      return found && isDelivered(send, addressOf(found.server, address), found.authorization)
    },
  }
}
