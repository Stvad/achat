import type {DeliveryNews, UploadNews} from './uploads'

export interface Delivery {
  /** `mxc://…`, as the message says it. */
  address: string
  /** Where the server takes the file. */
  to: string
  /** Until when, by this device's clock. */
  until: number
  file: Blob
  /** The server won't take it any more. Then with its status, null if the time ran out. */
  lost?: {status: number | null}
}
/** From public/sw/deliveries.js, which the service worker runs, too. */
export interface Deliveries {
  all(): Promise<Delivery[]>
  put(delivery: Delivery): Promise<unknown>
  remove(address: string): Promise<unknown>
}
export type DeliveryEnded = (status: number) => 'there' | 'login' | 'lost' | 'again'

/** Smaller ones are there nearly at once. */
const WORTH_IT = 1_000_000
const RESERVE_WITHIN_MS = 10_000
/** An address that runs out sooner is no use. */
const LEAST_MS = 10 * 60_000
const [FIRST_WAIT_MS, LONGEST_WAIT_MS] = [2000, 60_000]
/** Nobody has decided about it for that long, or its message is gone. */
const FORGET_MS = 30 * 24 * 3600_000

const IS_UPLOAD = /\/_matrix\/media\/[^/]+\/upload$/
/** What the engine calls a file that it has encrypted. Pictures of rooms and people have no message, and what isn't encrypted shouldn't lie around here. */
const ENCRYPTED = 'application/octet-stream'

const wait = (ms: number, signal: AbortSignal) => new Promise<void>(resolve => {
  const over = new AbortController()
  const end = () => {
    clearTimeout(timer)
    over.abort()
    resolve()
  }
  const timer = setTimeout(end, ms)
  self.addEventListener('online', end, {signal: over.signal})
  signal.addEventListener('abort', end, {signal: over.signal})
})

/**
 * The message first, and the file after it. For a large file the server gives an address at once, and takes the file later. So the engine hears that
 * it's there as soon as it's kept on this device, and sends the message, while this delivers it. Whatever is missing for that, it goes as it always did.
 *
 * `send` is the browser's, and `upload` says how it goes. `store` is on this device. All that goes to the server passes here, and says which login is good.
 */
export const createDeliveries = ({send, upload, store, ended, tell}: {
  send: typeof fetch
  upload: (tell: (news: UploadNews) => void) => typeof fetch
  store: Deliveries
  ended: DeliveryEnded
  tell: (news: UploadNews | DeliveryNews) => void
}) => {
  /** By server. */
  const logins = new Map<string, string>()
  const newLogin = new Set<() => void>()
  const running = new Map<string, AbortController>()

  const lose = async (delivery: Delivery, status: number | null) => {
    await store.put({...delivery, lost: {status}})
    tell({address: delivery.address, size: delivery.file.size, sent: 0, state: 'lost', status})
  }
  const loginOtherThan = (origin: string, used: string | undefined, signal: AbortSignal) => new Promise<string | undefined>(resolve => {
    const look = () => {
      const now = logins.get(origin)
      if (!signal.aborted && (now === undefined || now === used)) return
      newLogin.delete(look)
      resolve(now)
    }
    newLogin.add(look)
    signal.addEventListener('abort', look)
    look()
  })
  const deliver = async (delivery: Delivery, signal: AbortSignal) => {
    const {address, to, until, file} = delivery
    const {origin} = new URL(to)
    const say = (news: UploadNews) => {
      const isThere = news.state === 'failed' && news.status !== null && ended(news.status) === 'there'
      tell(isThere ? {...news, address, state: 'sent'} : {...news, address})
    }
    const via = upload(say)
    let refused: string | undefined
    for (let failures = 0; !signal.aborted; failures++) {
      if (Date.now() > until) return lose(delivery, null)
      const login = await loginOtherThan(origin, refused, signal)
      if (login === undefined || signal.aborted) return
      const status = await via(new Request(to, {method: 'PUT', body: file, signal, headers: {authorization: login, 'content-type': ENCRYPTED}})).then(answer => answer.status, () => null)
      if (signal.aborted) return
      const end = status === null ? 'again' : ended(status)
      if (end === 'there') return void await store.remove(address)
      if (end === 'lost') return lose(delivery, status)
      refused = end === 'login' ? login : undefined
      if (end === 'again') await wait(Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** failures), signal)
    }
  }
  const begin = (delivery: Delivery) => {
    if (running.has(delivery.address)) return
    const stop = new AbortController()
    running.set(delivery.address, stop)
    tell({address: delivery.address, size: delivery.file.size, sent: 0, state: 'going'})
    deliver(delivery, stop.signal).catch(error => console.warn('A file couldn’t be delivered', error)).finally(() => running.delete(delivery.address))
  }

  /** Null if the server gives none, for whatever reason. */
  const reserve = async (url: URL, login: string, signal: AbortSignal): Promise<Pick<Delivery, 'address' | 'to' | 'until'> | null> => {
    try {
      const answer = await send(`${url.origin}/_matrix/media/v1/create`, {method: 'POST', headers: {authorization: login}, signal: AbortSignal.any([signal, AbortSignal.timeout(RESERVE_WITHIN_MS)])})
      const {content_uri: address, unused_expires_at: until} = answer.ok ? await answer.json() as {content_uri?: unknown; unused_expires_at?: unknown} : {}
      const [, server, id] = typeof address === 'string' ? /^mxc:\/\/([^/?#]+)\/([\w-]+)$/.exec(address) ?? [] : []
      if (!server || typeof until !== 'number' || until < Date.now() + LEAST_MS) return null
      return {address: address as string, until, to: `${url.origin}/_matrix/media/v3/upload/${encodeURIComponent(server)}/${id}`}
    } catch {
      return null
    }
  }

  const resume = async () => {
    for (const delivery of await store.all()) {
      if (Date.now() > delivery.until + FORGET_MS) await store.remove(delivery.address)
      else if (delivery.lost) tell({address: delivery.address, size: delivery.file.size, sent: 0, state: 'lost', status: delivery.lost.status})
      else begin(delivery)
    }
  }

  const through: typeof fetch = async (input, init) => {
    const request = input instanceof Request && !init ? input : null
    const url = new URL(input instanceof Request ? input.url : input)
    const login = request?.headers.get('authorization')
    if (login && logins.get(url.origin) !== login) {
      logins.set(url.origin, login)
      newLogin.forEach(look => look())
    }
    const usual = upload(tell)
    if (!request || !login || request.method !== 'POST' || !IS_UPLOAD.test(url.pathname) || request.headers.get('content-type') !== ENCRYPTED) return usual(input, init)
    const {signal} = request
    const file = await request.clone().blob()
    if (file.size < WORTH_IT) return usual(input, init)
    const reserved = await reserve(url, login, signal)
    const delivery = reserved && {...reserved, file}
    const isKept = delivery && await store.put(delivery).then(() => true, () => false)
    if (!delivery || !isKept) return usual(input, init)
    if (signal.aborted) {
      await store.remove(delivery.address).catch(() => {})
      throw new DOMException('The upload was cancelled', 'AbortError')
    }
    begin(delivery)
    return Object.defineProperty(Response.json({content_uri: delivery.address}), 'url', {value: request.url}) // the engine crashes without an address
  }
  return {
    fetch: through,
    /** Goes on with what an earlier run left. */
    resume,
    /** Its message was deleted, or sent again. */
    drop: async (address: string) => {
      running.get(address)?.abort()
      await store.remove(address)
    },
    /** Puts a lost one on the server as it always was done, and gives its new address. */
    sendAgain: async (address: string): Promise<string> => {
      const delivery = (await store.all()).find(one => one.address === address)
      if (!delivery) throw new Error('The file isn’t on this device any more.')
      const {origin} = new URL(delivery.to)
      const login = logins.get(origin)
      if (!login) throw new Error('There’s no connection to the server.')
      const say = (news: UploadNews) => { if (news.state === 'going') tell({...news, address}) }
      const answer = await upload(say)(new Request(`${origin}/_matrix/media/v3/upload`, {method: 'POST', body: delivery.file, headers: {authorization: login, 'content-type': ENCRYPTED}}))
      const {content_uri: again} = answer.ok ? await answer.json() as {content_uri?: unknown} : {}
      if (typeof again === 'string') return again
      tell({address, size: delivery.file.size, sent: 0, state: 'lost', status: answer.status})
      throw new Error(`The server didn’t take it (error ${answer.status}).`)
    },
  }
}
