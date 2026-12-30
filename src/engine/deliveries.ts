import type {DeliveryNews, DeliveryPlace, UploadNews} from './uploads'

export interface Delivery {
  /** `mxc://…`, as the message says it. */
  address: string
  /** Where the server takes the file. */
  to: string
  /** Until when, by the server's clock. */
  until: number
  file: Blob
  /** The server won't take it any more. */
  lost?: {status: number}
  /** Its message, once that's out and the chat has seen it. */
  place?: DeliveryPlace
}
/** From public/sw/deliveries.js, which the service worker runs, too. */
export interface Deliveries {
  all(): Promise<Delivery[]>
  get(address: string): Promise<Delivery | undefined>
  put(delivery: Delivery): Promise<unknown>
  change(address: string, more: Partial<Delivery>): Promise<boolean>
  remove(address: string): Promise<unknown>
}
export type DeliveryEnded = (status: number, errcode?: unknown) => 'there' | 'perhaps' | 'login' | 'lost' | 'again'
export type IsDelivered = (send: typeof fetch, to: string, authorization: string, signal?: AbortSignal) => Promise<boolean>

/** Smaller ones are there nearly at once. */
export const WORTH_IT = 1_000_000
const RESERVE_WITHIN_MS = 10_000
/** The browser's storage now and then never answers. */
const STORED_WITHIN_MS = 10_000
/** An address that runs out sooner is no use. */
const LEAST_MS = 10 * 60_000
const [FIRST_WAIT_MS, LONGEST_WAIT_MS] = [2000, 60_000]
/** Nobody has decided about it for that long, or its message is gone. */
const FORGET_MS = 30 * 24 * 3600_000

const IS_UPLOAD = /\/_matrix\/media\/[^/]+\/upload$/
/** What the engine calls a file that it has encrypted. Pictures of rooms and people have no message, and what isn't encrypted shouldn't lie around here. */
const ENCRYPTED = 'application/octet-stream'

const inTime = <T>(work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The storage didn’t answer.')), STORED_WITHIN_MS) })]).finally(() => clearTimeout(timer))
}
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
 * Only for files that `announce` allows it for: the engine doesn't say which message an upload is for, so they're known by their size, which encrypting
 * doesn't change.
 *
 * `send` is the browser's, and `upload` says how it goes. `store` is on this device. All that goes to the server passes here, and says which login is good.
 */
export const createDeliveries = ({send, upload, store, ended, isDelivered, tell}: {
  send: typeof fetch
  upload: (tell: (news: UploadNews) => void) => typeof fetch
  store: Deliveries
  ended: DeliveryEnded
  isDelivered: IsDelivered
  tell: (news: UploadNews | DeliveryNews) => void
}) => {
  /** By server. */
  const logins = new Map<string, string>()
  const newLogin = new Set<() => void>()
  const running = new Map<string, AbortController>()
  /** By size. Once one of that size has to be there first, they all do. */
  const mayFollow = new Map<number, boolean>()

  const about = ({address, file: {size}, place}: Delivery) => ({address, size, ...place && {place}})
  /** Not by this try, whose own news would have said so: by an earlier one, or by the service worker. */
  const wasThere = (delivery: Delivery) => tell({...about(delivery), sent: delivery.file.size, state: 'sent', sendMs: 0, answerMs: null, status: null})
  const loginOtherThan = (origin: string, used: string | undefined, signal: AbortSignal) => new Promise<string | undefined>(resolve => {
    const over = new AbortController()
    const look = () => {
      const now = logins.get(origin)
      if (!signal.aborted && (now === undefined || now === used)) return
      newLogin.delete(look)
      over.abort()
      resolve(now)
    }
    newLogin.add(look)
    signal.addEventListener('abort', look, {signal: over.signal})
    look()
  })
  const deliver = async (delivery: Delivery, signal: AbortSignal) => {
    const {address, to, file} = delivery
    const {origin} = new URL(to)
    const via = upload(news => { if (news.state === 'going' || news.status !== 409) tell({...news, address}) }) // what that means isn't known yet
    let refused: string | undefined
    for (let failures = 0; !signal.aborted; failures++) {
      const login = await loginOtherThan(origin, refused, signal)
      if (login === undefined || signal.aborted) return
      if (await inTime(store.get(address)).then(found => !found, () => false)) return signal.aborted ? undefined : wasThere(delivery)
      const [status, errcode] = await via(new Request(to, {method: 'PUT', body: file, signal, headers: {authorization: login, 'content-type': ENCRYPTED}}))
        .then(async answer => [answer.status, answer.ok ? undefined : (await answer.json().catch(() => null) as {errcode?: unknown} | null)?.errcode] as const, () => [null, undefined] as const)
      if (signal.aborted) return
      let end = status === null ? 'again' : ended(status, errcode)
      if (end === 'perhaps') {
        end = await isDelivered(send, to, login, signal) ? 'there' : 'again'
        if (end === 'there') wasThere(delivery)
      }
      if (end === 'there') return void await store.remove(address)
      if (end === 'lost') {
        const lost = {status: status!}
        if (await store.change(address, {lost})) tell({...about((await store.get(address)) ?? delivery), sent: 0, state: 'lost', ...lost})
        else if (!signal.aborted) wasThere(delivery)
        return
      }
      refused = end === 'login' ? login : undefined
      if (end === 'again') await wait(Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** failures), signal)
    }
  }
  const begin = (delivery: Delivery) => {
    if (running.has(delivery.address)) return // it was stored just when those of an earlier run were read
    const stop = new AbortController()
    running.set(delivery.address, stop)
    tell({...about(delivery), sent: 0, state: 'going'})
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
    let left: Delivery[] | null = null
    for (let failures = 0; !left; failures++) {
      left = await inTime(store.all()).catch(() => null)
      if (!left) await wait(Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** failures), new AbortController().signal)
    }
    for (const delivery of left) {
      if (Date.now() > delivery.until + FORGET_MS) await store.remove(delivery.address)
      else if (delivery.lost) tell({...about(delivery), sent: 0, state: 'lost', ...delivery.lost})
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
    if (file.size < WORTH_IT || !mayFollow.get(file.size)) return usual(input, init)
    const reserved = await reserve(url, login, signal)
    const delivery = reserved && {...reserved, file}
    if (!delivery) return usual(input, init)
    const keeping = store.put(delivery)
    if (!await inTime(keeping).then(() => true, () => false)) {
      void keeping.then(() => store.remove(delivery.address)).catch(() => {}) // too late
      return usual(input, init)
    }
    if (signal.aborted) {
      await store.remove(delivery.address).catch(() => {})
      throw new DOMException('The upload was cancelled', 'AbortError')
    }
    begin(delivery)
    return Object.defineProperty(Response.json({content_uri: delivery.address}), 'url', {value: request.url}) // the engine crashes without an address
  }
  return {
    fetch: through,
    /** Call it before the engine gets a file: whether its message may go out before it. Otherwise, and after a restart, it doesn't. */
    announce: (size: number, may: boolean) => void mayFollow.set(size, may && mayFollow.get(size) !== false),
    /** Goes on with what an earlier run left. */
    resume,
    /** Its message was deleted, or sent again. */
    drop: async (address: string) => {
      running.get(address)?.abort()
      await store.remove(address)
    },
    /** Says which message it's for. */
    place: async (address: string, place: DeliveryPlace) => { await store.change(address, {place}) },
    /** Puts a lost one on the server as it always was done, and gives its new address. It stays lost until it's dropped. */
    sendAgain: async (address: string): Promise<string> => {
      const delivery = await store.get(address)
      if (!delivery) throw new Error('The file isn’t on this device any more.')
      const {origin} = new URL(delivery.to)
      const login = logins.get(origin)
      if (!login) throw new Error('There’s no connection to the server.')
      const answer = await upload(() => {})(new Request(`${origin}/_matrix/media/v3/upload`, {method: 'POST', body: delivery.file, headers: {authorization: login, 'content-type': ENCRYPTED}}))
        .catch(() => { throw new Error('The connection broke off.') })
      const {content_uri: again} = answer.ok ? await answer.json() as {content_uri?: unknown} : {}
      if (typeof again === 'string') return again
      throw new Error(`The server didn’t take it (error ${answer.status}).`)
    },
  }
}
