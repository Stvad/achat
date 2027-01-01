import {urlOf} from './syncBrake'

/** How a file on its way to the server is doing. The engine doesn't say which message it's for, so it goes by its size in bytes,
 *  which encrypting doesn't change. */
export type UploadNews = {size: number; sent: number; address?: undefined; place?: undefined; onlyHere?: undefined} & ({state: 'going'} | UploadEnd)
/** The message of a file, for when it isn't loaded. `caption` is as it was changed to last, null if it was never changed. */
export interface DeliveryPlace {
  roomId: string
  eventId: string
  threadId: string | null
  /** For people. Not its file's name if that was hidden. */
  name: string
  caption: string | null
}
/** The same for one whose message is out already (deliveries.ts), so it's known by its address. `lost`: the server won't take it any more. `onlyHere`: the browser had it to
 *  deliver in the background, and won't get it again. */
export type DeliveryNews = {size: number; sent: number; address: string; place?: DeliveryPlace; onlyHere?: true} & ({state: 'going'} | UploadEnd | {state: 'lost'; status: number | null})
export interface UploadEnd {
  state: 'sent' | 'failed' | 'cancelled'
  /** How long the bytes took to go out, or did until it ended. */
  sendMs: number
  /** From then on, until the server answered, and with which status. Null if it didn't. */
  answerMs: number | null
  status: number | null
}

/** With so many looks in a row at which nothing more had gone out, the connection is dead, and only a new one helps. Counted, not
 *  measured, because in the background time goes on and nothing else does. */
const [LOOK_EVERY_MS, MOST_LOOKS] = [10_000, 12]
/** All counts as out once the last bytes are in the device's buffers, which hold a few MB. On a slow connection they're still on
 *  their way for minutes then, and ended, it would begin again from zero each time. A server can take a while to store a large
 *  file, too. Only what's so small that it nearly always gets through waits no longer than usual, or a dead connection would hold it up. */
const [LARGE, MOST_LOOKS_AFTER_LARGE] = [500_000, 60]
/** WebKit says it thousands of times for one file. */
export const TELL_EVERY_MS = 100
const HAS_NO_BODY = new Set([204, 205, 304])

const IS_UPLOAD = /\/media\/.*upload/

const headersOf = (request: XMLHttpRequest) =>
  new Headers(request.getAllResponseHeaders().trim().split(/[\r\n]+/).filter(Boolean).map((line): [string, string] => {
    const colon = line.indexOf(':')
    return [line.slice(0, colon), line.slice(colon + 1).trim()]
  }))

/** What stands before a Matrix server says it in its own way, and nobody would hear the reason. */
const inMatrixWords = (status: number, body: ArrayBuffer): BodyInit | null => {
  const isMatrix = () => {
    try {
      return typeof (JSON.parse(new TextDecoder().decode(body)) as {errcode?: unknown} | null)?.errcode === 'string'
    } catch {
      return false
    }
  }
  if (status === 413 && !isMatrix()) return JSON.stringify({errcode: 'M_TOO_LARGE', error: 'Too large'})
  return body.byteLength ? body : null
}

/** Sends files with `XMLHttpRequest`, because `fetch` can't say how much has gone out, and neither can the engine in a browser.
 *  To the engine it's the same as `fetch`. */
export const followUploads = (send: typeof fetch, tell: (news: UploadNews) => void): typeof fetch => async (input, init) => {
  const {pathname, href} = urlOf(input)
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
  if ((method !== 'POST' && method !== 'PUT') || !IS_UPLOAD.test(pathname)) return send(input, init)
  // Not wrapped in another without need: WebKit then loses the signal to end it (`held` in syncBrake.ts).
  const request = input instanceof Request && !init ? input : new Request(input, init)
  const {signal, headers} = request
  const file = await request.blob()
  if (signal.aborted) throw new DOMException('The upload was cancelled', 'AbortError')
  const {size} = file
  return new Promise((resolve, reject) => {
    const sending = new XMLHttpRequest()
    const giveUp = () => sending.abort()
    const began = performance.now()
    let sent = 0
    let allOut: number | null = null
    let [looks, toldAt] = [0, -Infinity]
    const looking = setInterval(() => { if (++looks >= (allOut !== null && size >= LARGE ? MOST_LOOKS_AFTER_LARGE : MOST_LOOKS)) sending.abort() }, LOOK_EVERY_MS)
    const end = (state: UploadEnd['state'], status: number | null = null) => {
      const now = performance.now()
      const out = allOut ?? now
      tell({size, sent, state, sendMs: out - began, answerMs: status === null ? null : now - out, status})
    }
    sending.open(method, href)
    sending.responseType = 'arraybuffer'
    headers.forEach((value, name) => sending.setRequestHeader(name, value))
    sending.upload.onprogress = ({loaded}) => {
      sent = Math.min(loaded, size)
      looks = 0
      const now = performance.now()
      if (now - toldAt < TELL_EVERY_MS && sent < size) return
      toldAt = now
      tell({size, sent, state: 'going'})
    }
    sending.upload.onload = () => {
      allOut = performance.now()
      looks = 0
    }
    sending.onload = () => {
      const {status, statusText} = sending
      try {
        const body = HAS_NO_BODY.has(status) ? null : inMatrixWords(status, sending.response as ArrayBuffer)
        const answer = new Response(body, {status, statusText, headers: headersOf(sending)})
        end(answer.ok ? 'sent' : 'failed', status)
        resolve(Object.defineProperty(answer, 'url', {value: sending.responseURL || href})) // the engine crashes without an address
      } catch (error) { // such as a status that there isn't
        end('failed', status)
        reject(new TypeError('The answer makes no sense', {cause: error}))
      }
    }
    sending.onerror = () => {
      end('failed')
      reject(new TypeError('Failed to fetch'))
    }
    sending.onabort = () => {
      end(signal.aborted ? 'cancelled' : 'failed')
      reject(signal.aborted ? new DOMException('The upload was cancelled', 'AbortError') : new TypeError('The upload got no further'))
    }
    sending.onloadend = () => {
      clearInterval(looking)
      request.signal.removeEventListener('abort', giveUp) // `request`, so that it's kept until then
    }
    signal.addEventListener('abort', giveUp)
    tell({size, sent, state: 'going'})
    sending.send(file)
  })
}
