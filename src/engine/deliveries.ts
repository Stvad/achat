import type {DeliveryNews, DeliveryPlace, UploadNews} from './uploads'

export interface Delivery {
  /** `mxc://…`, as the message says it. */
  address: string
  /** Where the server takes the file. */
  to: string
  /** Until when, by the server's clock. */
  until: number
  /** Whose it is. Somebody else can sign in on this device later. */
  owner: string
  file: Blob
  /** The server won't take it any more. */
  lost?: {status: number | null}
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
/** Null if nobody can say now. */
export type IsDelivered = (send: typeof fetch, to: string, authorization: string, signal?: AbortSignal) => Promise<boolean | null>
/** The login that's on the device (public/sw/login.js), which this never renews. */
export type Borrow = () => Promise<{homeserver: string; token: string; userId: string; why?: undefined} | {why: string}>

/** Smaller ones are there nearly at once. */
export const WORTH_IT = 1_000_000
const RESERVE_WITHIN_MS = 10_000
/** The browser's storage now and then never answers. */
const STORED_WITHIN_MS = 10_000
/** An address that runs out sooner is no use. */
const LEAST_MS = 10 * 60_000
const [FIRST_WAIT_MS, LONGEST_WAIT_MS] = [2000, 60_000]
/** Until a login is looked for again without having heard of a new one. */
const LOGIN_WAIT_MS = 30_000
/** For how much a clock can be wrong. */
const SPARE_MS = 3600_000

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
 * `send` is the browser's, and `upload` says how it goes. `store` is on this device. `busy` gets a promise for as long as something is being delivered.
 */
export const createDeliveries = ({send, upload, store, ended, isDelivered, borrow, tell, busy}: {
  send: typeof fetch
  upload: (tell: (news: UploadNews) => void) => typeof fetch
  store: Deliveries
  ended: DeliveryEnded
  isDelivered: IsDelivered
  borrow: Borrow
  tell: (news: UploadNews | DeliveryNews) => void
  busy: (until: Promise<void>) => void
}) => {
  /** The last that passed here. Another one means that there's a new login on the device. */
  let seen: string | null = null
  let isNew = new AbortController()
  const running = new Map<string, {stop: AbortController; ended: Promise<void>}>()
  /** By size. Once one of that size has to be there first, they all do. */
  const mayFollow = new Map<number, boolean>()

  const about = ({address, file: {size}, place}: Delivery) => ({address, size, ...place && {place}})
  /** Not by this try, whose own news would have said so: by an earlier one, or by the service worker. */
  const wasThere = (delivery: Delivery) => tell({...about(delivery), sent: delivery.file.size, state: 'sent', sendMs: 0, answerMs: null, status: null})
  /** Only its owner's, and only for the server that it goes to. */
  const fits = ({owner, to}: Pick<Delivery, 'owner' | 'to'>, login: {homeserver: string; userId: string}) =>
    login.userId === owner && new URL(login.homeserver).origin === new URL(to).origin
  /** Waits for one that isn't `refused`. Null if it's somebody else's. */
  const loginFor = async (delivery: Delivery, refused: string | undefined, signal: AbortSignal): Promise<string | null> => {
    while (!signal.aborted) {
      const newer = isNew.signal
      const login = await inTime(borrow()).catch(() => null)
      if (login && login.why === undefined) {
        if (!fits(delivery, login)) return null
        if (login.token !== refused) return login.token
      }
      await wait(LOGIN_WAIT_MS, AbortSignal.any([signal, newer]))
    }
    return null
  }
  const lose = async (delivery: Delivery, status: number | null, place?: DeliveryPlace) => {
    const lost = {status}
    await inTime(store.change(delivery.address, {lost}).then(async isKept => { if (!isKept) await store.put({...delivery, place, lost}) }))
      .catch(error => console.warn('A lost file can’t be noted', error))
    // Somebody else may have signed in meanwhile. Then its owner hears of it the next time.
    const login = await inTime(borrow()).catch(() => null)
    if (login?.why === undefined && login?.userId === delivery.owner) tell({...about({...delivery, place}), sent: 0, state: 'lost', status})
  }
  const deliver = async (delivery: Delivery, signal: AbortSignal) => {
    const {address, to, file, until} = delivery
    const via = upload(news => { if (news.state === 'going' || news.status !== 409) tell({...news, address}) }) // what that means isn't known yet
    let refused: string | undefined
    for (let failures = 0; !signal.aborted; failures++) {
      const token = await loginFor(delivery, refused, signal)
      if (token === null || signal.aborted) return // it stays here for whoever it belongs to
      const authorization = `Bearer ${token}`
      const isThere = () => isDelivered(send, to, authorization, signal)
      const kept = await inTime(store.get(address)).catch(() => delivery)
      if (!kept) {
        // The service worker has delivered it, or the browser has lost it. The bytes are still here.
        if (signal.aborted) return
        const has = await isThere()
        if (signal.aborted) return
        if (has) return wasThere(delivery)
        await inTime(store.put(delivery)).catch(() => {})
        if (signal.aborted) return // `drop` removes it again
      }
      const [status, errcode] = await via(new Request(to, {method: 'PUT', body: file, signal, headers: {authorization, 'content-type': ENCRYPTED}}))
        .then(async answer => [answer.status, answer.ok ? undefined : (await answer.json().catch(() => null) as {errcode?: unknown} | null)?.errcode] as const, () => [null, undefined] as const)
      if (signal.aborted) return
      const end = status === null ? 'again' : ended(status, errcode)
      if (end === 'there') return void await store.remove(address)
      // Only the server knows whether an earlier try got through, or another one did.
      const isLate = end === 'again' && Date.now() > until + SPARE_MS
      const has = end === 'perhaps' || end === 'lost' || isLate ? await isThere() : null
      if (signal.aborted) return
      if (has) {
        wasThere(delivery)
        return void await store.remove(address)
      }
      if (end === 'lost' || (isLate && has === false)) return lose(delivery, status, kept?.place)
      refused = end === 'login' ? token : undefined
      if (end === 'again' || end === 'perhaps') await wait(Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** failures), signal)
    }
  }
  let release = () => {}
  const begin = (delivery: Delivery) => {
    if (running.has(delivery.address)) return // it was stored just when those of an earlier run were read
    const stop = new AbortController()
    if (running.size === 0) busy(new Promise(resolve => { release = resolve }))
    tell({...about(delivery), sent: 0, state: 'going'})
    const ended = deliver(delivery, stop.signal).catch(error => console.warn('A file couldn’t be delivered', error)).finally(() => {
      running.delete(delivery.address)
      if (running.size === 0) release()
    })
    running.set(delivery.address, {stop, ended})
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
    const never = new AbortController().signal
    const insist = async <T>(look: () => Promise<T | null>): Promise<T> => {
      for (let failures = 0; ; failures++) {
        const found = await inTime(look()).catch(() => null)
        if (found !== null) return found
        await wait(Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** failures), never)
      }
    }
    const left = await insist(store.all)
    if (!left.length) return
    const me = await insist(async () => {
      const login = await borrow()
      return login.why === undefined ? login.userId : null
    })
    for (const delivery of left.filter(({owner}) => owner === me)) {
      if (delivery.lost) tell({...about(delivery), sent: 0, state: 'lost', ...delivery.lost})
      else begin(delivery)
    }
  }

  const through: typeof fetch = async (input, init) => {
    const request = input instanceof Request && !init ? input : null
    const url = new URL(input instanceof Request ? input.url : input)
    const login = request?.headers.get('authorization')
    if (login && login !== seen) {
      seen = login
      isNew.abort()
      isNew = new AbortController()
    }
    const usual = upload(tell)
    if (!request || !login || request.method !== 'POST' || !IS_UPLOAD.test(url.pathname) || request.headers.get('content-type') !== ENCRYPTED) return usual(input, init)
    const {signal} = request
    const file = await request.clone().blob()
    if (file.size < WORTH_IT || !mayFollow.get(file.size)) return usual(input, init)
    const reserved = await reserve(url, login, signal)
    const mine = reserved && await inTime(borrow()).catch(() => null)
    const delivery = mine && mine.why === undefined && `Bearer ${mine.token}` === login && {...reserved, file, owner: mine.userId}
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
      const delivering = running.get(address)
      delivering?.stop.abort()
      await delivering?.ended // it may be storing something just now
      await store.remove(address)
    },
    /** Says which message it's for. */
    place: async (address: string, place: DeliveryPlace) => { await store.change(address, {place}) },
    /** Puts a lost one on the server as it always was done, and gives its new address. It stays lost until it's dropped. */
    sendAgain: async (address: string): Promise<string> => {
      const delivery = await store.get(address)
      if (!delivery) throw new Error('The file isn’t on this device any more.')
      const {origin} = new URL(delivery.to)
      const login = await inTime(borrow())
      if (login.why !== undefined || !fits(delivery, login)) throw new Error('This file is somebody else’s.')
      const answer = await upload(() => {})(new Request(`${origin}/_matrix/media/v3/upload`, {method: 'POST', body: delivery.file, headers: {authorization: `Bearer ${login.token}`, 'content-type': ENCRYPTED}}))
        .catch(() => { throw new Error('The connection broke off.') })
      const {content_uri: again} = answer.ok ? await answer.json() as {content_uri?: unknown} : {}
      if (typeof again === 'string') return again
      throw new Error(`The server didn’t take it (error ${answer.status}).`)
    },
  }
}
