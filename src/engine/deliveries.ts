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
  /** When the browser got it to deliver in the background. It doesn't get it again, or it could begin from the start for ever. */
  handedOver?: number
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
/** Longer than a browser lets the service worker go on: 5 minutes in Chromium. */
const TURN_WITHIN_MS = 330_000
/** Until the browser is asked again about one that it delivers in the background. It says so itself when that ends. */
const BACKGROUND_LOOK_MS = 60_000
/** The browser has had one for too long: it can be paused in its notification, and nothing says so. Longer than a slow connection takes. */
const tookTooLong = ({handedOver, file: {size}}: Delivery) => handedOver !== undefined && Date.now() > handedOver + 5 * 60_000 + size / 50
/** For how much a clock can be wrong. */
const SPARE_MS = 3600_000

const IS_UPLOAD = /\/_matrix\/media\/[^/]+\/upload$/
/** What the engine calls a file that it has encrypted. Pictures of rooms and people have no message, and what isn't encrypted shouldn't lie around here. */
const ENCRYPTED = 'application/octet-stream'

const inTime = <T>(work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The storage didn’t answer.')), STORED_WITHIN_MS) })]).finally(() => clearTimeout(timer))
}
/** One signal for several. WebKit forgets those that `AbortSignal.any` makes, and then nothing ends what they're for. */
const either = (...signals: AbortSignal[]): AbortSignal => {
  const first = new AbortController()
  for (const signal of signals) {
    if (signal.aborted) first.abort(signal.reason)
    signal.addEventListener('abort', () => first.abort(signal.reason), {signal: first.signal})
  }
  return first.signal
}
const wait = (ms: number, signal: AbortSignal, orOnline = true) => new Promise<void>(resolve => {
  const over = new AbortController()
  const end = () => {
    clearTimeout(timer)
    over.abort()
    resolve()
  }
  const timer = setTimeout(end, ms)
  if (orOnline) self.addEventListener('online', end, {signal: over.signal})
  signal.addEventListener('abort', end, {signal: over.signal})
})

/**
 * The message first, and the file after it. For a large file the server gives an address at once, and takes the file later. So the engine hears that
 * it's there as soon as it's kept on this device, and sends the message, while this delivers it. Whatever is missing for that, it goes as it always did.
 * Only for files that `announce` allows it for: the engine doesn't say which message an upload is for, so they're known by their size, which encrypting
 * doesn't change.
 *
 * Only one delivers a file at a time. Once the browser has taken one to deliver in the background, which goes on without achat, this stops its own try, and
 * begins another only if that ended without the server having it. `isInBackground` asks the browser, and with `isTooLong` ends that if achat is on the screen.
 *
 * `send` is the browser's, and `upload` says how it goes. `store` is on this device. `busy` gets a promise for as long as something is being delivered,
 * and says when that may begin: the service worker can be delivering what an earlier run left.
 */
export const createDeliveries = ({send, upload, store, ended, isDelivered, isInBackground, borrow, tell, busy}: {
  send: typeof fetch
  upload: (tell: (news: UploadNews) => void) => typeof fetch
  store: Deliveries
  ended: DeliveryEnded
  isDelivered: IsDelivered
  isInBackground: (address: string, isTooLong: boolean) => Promise<boolean>
  borrow: Borrow
  tell: (news: UploadNews | DeliveryNews) => void
  busy: (until: Promise<void>) => Promise<void>
}) => {
  /** The last that passed here. Another one means that there's a new login on the device. */
  let seen: string | null = null
  let isNew = new AbortController()
  const running = new Map<string, {stop: AbortController; ended: Promise<void>}>()
  /** For each that's running: the browser has taken it, or is done with it. */
  const heard = new Map<string, AbortController>()
  const hearing = (address: string) => {
    const now = heard.get(address)
    if (now && !now.signal.aborted) return now.signal
    const next = new AbortController()
    heard.set(address, next)
    return next.signal
  }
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
      await wait(LOGIN_WAIT_MS, either(signal, newer))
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
    let refused: string | undefined
    /** The last try ended so that only the server can say whether it has the file. If not, it `isOver` with those that it refused. */
    let unsure: {isOver: boolean; status: number | null} | null = null
    const pause = (failures: number) => wait(Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** failures), signal)
    for (let failures = 0; !signal.aborted; failures++) {
      const token = await loginFor(delivery, refused, signal)
      if (token === null || signal.aborted) return // it stays here for whoever it belongs to
      const news = hearing(address) // before asking, or it could end in between
      const before = await inTime(store.get(address)).catch(() => undefined)
      if (await inTime(isInBackground(address, !!before && tookTooLong(before))).catch(() => false)) {
        failures = -1
        await wait(BACKGROUND_LOOK_MS, either(signal, news))
        continue
      }
      const authorization = `Bearer ${token}`
      const kept = await inTime(store.get(address)).catch(() => delivery)
      // Without `kept` the service worker has delivered it, or the browser has lost it. The bytes are still here.
      if (!kept || kept.handedOver || unsure) {
        if (signal.aborted) return
        const has = await isDelivered(send, to, authorization, signal)
        if (signal.aborted) return
        if (has) {
          wasThere(delivery)
          return void (kept && await store.remove(address))
        }
        if (unsure) {
          if (has === false && unsure.isOver) return lose(delivery, unsure.status, kept?.place)
          if (has === false) unsure = null
          await pause(failures) // while nobody can say, sending all of it again would be for nothing
          continue
        }
      }
      if (!kept) {
        await inTime(store.put(delivery)).catch(() => {})
        if (signal.aborted) return // `drop` removes it again
      }
      const isTaken = () => news.aborted && !signal.aborted
      // What 409 means isn't known yet, and one that somebody else goes on with isn't cancelled.
      const via = upload(one => { if (one.state === 'going' || (one.status !== 409 && !isTaken())) tell({...one, address, ...kept?.handedOver && {onlyHere: true}}) })
      const [status, errcode] = await via(new Request(to, {method: 'PUT', body: file, signal: either(signal, news), headers: {authorization, 'content-type': ENCRYPTED}}))
        .then(async answer => [answer.status, answer.ok ? undefined : (await answer.json().catch(() => null) as {errcode?: unknown} | null)?.errcode] as const, () => [null, undefined] as const)
      if (signal.aborted) return
      if (status === null && isTaken()) {
        failures = -1
        continue
      }
      const end = status === null ? 'again' : ended(status, errcode)
      if (end === 'there') return void await store.remove(address)
      refused = end === 'login' ? token : undefined
      // Only the server knows whether an earlier try got through, or another one did.
      const isOver = end === 'lost' || (end === 'again' && Date.now() > until + SPARE_MS)
      if (isOver || end === 'perhaps') {
        unsure = {isOver, status}
        failures--
      } else if (end !== 'login') await pause(failures)
    }
  }
  let release = () => {}
  let turn = Promise.resolve()
  const begin = (delivery: Delivery) => {
    if (running.has(delivery.address)) return // it was stored just when those of an earlier run were read
    const stop = new AbortController()
    if (running.size === 0) turn = busy(new Promise(resolve => { release = resolve }))
    tell({...about(delivery), sent: 0, state: 'going'})
    const mine = Promise.race([turn, wait(TURN_WITHIN_MS, stop.signal, false)])
    const ended = mine.then(() => deliver(delivery, stop.signal)).catch(error => console.warn('A file couldn’t be delivered', error)).finally(() => {
      running.delete(delivery.address)
      heard.delete(delivery.address)
      if (running.size === 0) release()
    })
    running.set(delivery.address, {stop, ended})
  }

  /** Null if the server gives none, for whatever reason. */
  const reserve = async (url: URL, login: string, signal: AbortSignal): Promise<Pick<Delivery, 'address' | 'to' | 'until'> | null> => {
    try {
      const answer = await send(`${url.origin}/_matrix/media/v1/create`, {method: 'POST', headers: {authorization: login}, signal: either(signal, AbortSignal.timeout(RESERVE_WITHIN_MS))})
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
    const delivery = mine && mine.why === undefined && `Bearer ${mine.token}` === login && fits({owner: mine.userId, to: reserved.to}, mine) && {...reserved, file, owner: mine.userId}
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
    /** Call it when the browser has taken a file to deliver in the background, and when that has ended, however it did. */
    changedHands: (address: string) => heard.get(address)?.abort(),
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
