import type {Before, SavedSession} from './savedSession'

const isForm = (input: RequestInfo | URL): input is Request =>
  input instanceof Request && input.method === 'POST' && !!input.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')
interface Said { access_token?: unknown; refresh_token?: unknown; error?: unknown }
const saidIn = async (answer: Response) => (await answer.clone().json().catch(() => null) as Said | null) ?? {}
/** The server won't ever take this token again. The engine takes it for having been signed out. */
const isRefusal = ({status}: Response, {error}: Said) => status === 400 && error === 'invalid_grant'

/**
 * The login server takes a used refresh token again for as long as nobody has used what it gave out for it, and then ends that. So a renewal
 * that arrives late, from a service worker that was ended or an achat that was closed in the middle, can end the login that came after it.
 * But then the token before works again. So that's kept, and tried once the server refuses the newest for good. Only if it refuses that one,
 * too, the engine hears of a refusal. Anything else is a failure to it, after which it asks again.
 *
 * Every other request goes on as it is: WebKit loses the signal to end one if it's wrapped in another (`held` in syncBrake.ts).
 *
 * The engine uses a new login at once, and saves it meanwhile. If achat were closed in between, the device would have the old one, which
 * the server doesn't take any more once the new one was used. So requests with a new login wait until `isSaved` hears that it's on the
 * device, or until the storage has had its time.
 *
 * While achat is asleep, the service worker renews the login, too. So this holds the login (`hold`, from soleTab.ts) from before it asks until
 * the new one is on the device. The service worker keeps its hands off as long as that takes, also if this falls asleep in the middle. And
 * what it has saved meanwhile (`newer`) is the answer, instead of one from the server.
 *
 * `before` gives the token before this one from the storage, and rejects if that doesn't say. `latest` is for saving it together with the
 * login that it's of (savedSession.ts): apart from each other, achat could be closed between the two, and neither would help.
 */
export interface Renewals { fetch: typeof fetch; latest(): Before | undefined; isSaved(login: string): void }
/** As long as the engine waits to be told whether its login is saved. */
const SAVES_WITHIN_MS = 10_000
export const rescueRenewals = (send: typeof fetch, {before, newer}: Pick<SavedSession, 'before' | 'newer'>, hold: () => Promise<() => void>): Renewals => {
  let latest: Before | undefined
  let unsaved: {authorization: string; refresh: string; saved: Promise<void>; end: () => void} | undefined
  /** Gives the login back. `of` is the refresh token that has to be on the device before, if there's one. */
  let held: {letGo: () => void; of?: string} | undefined
  const letGo = () => {
    held?.letGo()
    held = undefined
  }
  const waitToBeSaved = (access: string, refresh: string) => {
    unsaved?.end()
    const {promise: saved, resolve} = Promise.withResolvers<void>()
    const mine = {authorization: `Bearer ${access}`, refresh, saved, end: () => {
      clearTimeout(timer)
      if (unsaved === mine) unsaved = undefined
      resolve()
    }}
    const timer = setTimeout(mine.end, SAVES_WITHIN_MS)
    unsaved = mine
  }
  const underway = new Set<Request>()
  /** One after the other, as the engine does it, too. */
  let turn: Promise<unknown> = Promise.resolve()
  let isRenewing = false
  const ask = async (request: Request, token: string) => {
    const answer = await send(request)
    const said = await saidIn(answer)
    if (answer.ok && typeof said.refresh_token === 'string') {
      latest = {of: said.refresh_token, refresh_token: token}
      if (held) held.of = said.refresh_token
      if (typeof said.access_token === 'string') waitToBeSaved(said.access_token, said.refresh_token)
    }
    return {answer, isRefused: isRefusal(answer, said)}
  }
  const renew = async (request: Request, given: URLSearchParams, token: string) => {
    const again = request.clone()
    underway.add(again)
    try {
      const first = await ask(request, token)
      if (!first.isRefused) return first
      const older = latest?.of === token ? latest.refresh_token : await before(token)
      if (!older) return first
      given.set('refresh_token', older)
      const second = new Request(again.url, {method: 'POST', headers: again.headers, signal: again.signal, body: given.toString()})
      underway.add(second)
      try {
        const rescued = await ask(second, older)
        return rescued.isRefused ? first : rescued
      } finally {
        underway.delete(second)
      }
    } finally {
      underway.delete(again)
    }
  }
  const fromDevice = async (token: string, url: string) => {
    const tokens = await newer(token)
    return tokens && Object.defineProperty(Response.json({...tokens, token_type: 'Bearer'}), 'url', {value: url}) // the engine crashes without an address
  }
  const renewHolding = async (request: Request, given: URLSearchParams, token: string) => {
    held ??= {letGo: await hold()}
    isRenewing = true
    try {
      const known = await fromDevice(token, request.url).catch(() => undefined) // the storage may only not work now, and the login can still be good
      if (known) return known
      const {answer, isRefused} = await renew(request, given, token)
      // Before this counts as signed out, the device has to say that there's none.
      return isRefused ? await fromDevice(token, request.url) ?? answer : answer
    } finally {
      isRenewing = false
      if (!held.of) letGo()
    }
  }
  const renewAlone = (request: Request, given: URLSearchParams, token: string): Promise<Response> => {
    const mine = turn.then(() => renewHolding(request, given, token))
    turn = mine.catch(() => {})
    return mine
  }
  return {
    latest: () => latest,
    isSaved: login => {
      if (unsaved && login.includes(unsaved.refresh)) unsaved.end()
      if (!held?.of || !login.includes(held.of)) return
      held.of = undefined
      if (!isRenewing) letGo()
    },
    fetch: async (input, init) => {
      if (unsaved && input instanceof Request && input.headers.get('authorization') === unsaved.authorization) await unsaved.saved
      if (!isForm(input)) return send(input, init)
      const given = new URLSearchParams(await input.clone().text())
      const token = given.get('refresh_token')
      return given.get('grant_type') === 'refresh_token' && token ? renewAlone(input, given, token) : send(input, init)
    },
  }
}
