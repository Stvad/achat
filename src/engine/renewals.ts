import type {Before} from './savedSession'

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
 * `before` gives the token before this one from the storage, and rejects if that doesn't say. `latest` is for saving it together with the
 * login that it's of (savedSession.ts): apart from each other, achat could be closed between the two, and neither would help.
 */
export interface Renewals { fetch: typeof fetch; latest(): Before | undefined; isSaved(login: string): void }
/** As long as the engine waits to be told whether its login is saved. */
const SAVES_WITHIN_MS = 10_000
export const rescueRenewals = (send: typeof fetch, before: (refresh: string) => Promise<string | undefined>): Renewals => {
  let latest: Before | undefined
  let unsaved: {authorization: string; refresh: string; saved: Promise<void>; end: () => void} | undefined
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
  const ask = async (request: Request, token: string) => {
    const answer = await send(request)
    const said = await saidIn(answer)
    if (answer.ok && typeof said.refresh_token === 'string') {
      latest = {of: said.refresh_token, refresh_token: token}
      if (typeof said.access_token === 'string') waitToBeSaved(said.access_token, said.refresh_token)
    }
    return {answer, isRefused: isRefusal(answer, said)}
  }
  const renew = async (request: Request, given: URLSearchParams, token: string) => {
    const again = request.clone()
    underway.add(again)
    try {
      const {answer, isRefused} = await ask(request, token)
      if (!isRefused) return answer
      const older = latest?.of === token ? latest.refresh_token : await before(token)
      if (!older) return answer
      given.set('refresh_token', older)
      const second = new Request(again.url, {method: 'POST', headers: again.headers, signal: again.signal, body: given.toString()})
      underway.add(second)
      try {
        const rescued = await ask(second, older)
        return rescued.isRefused ? answer : rescued.answer
      } finally {
        underway.delete(second)
      }
    } finally {
      underway.delete(again)
    }
  }
  return {
    latest: () => latest,
    isSaved: login => { if (unsaved && login.includes(unsaved.refresh)) unsaved.end() },
    fetch: async (input, init) => {
      if (unsaved && input instanceof Request && input.headers.get('authorization') === unsaved.authorization) await unsaved.saved
      if (!isForm(input)) return send(input, init)
      const given = new URLSearchParams(await input.clone().text())
      const token = given.get('refresh_token')
      return given.get('grant_type') === 'refresh_token' && token ? renew(input, given, token) : send(input, init)
    },
  }
}
