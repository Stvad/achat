import type {SavedSession} from './savedSession'

/** From public/sw/login.js, which the service worker runs, too. */
interface Newer {token: string; refresh: string; why?: undefined}
export interface Keeper {
  newer(about: {account: string; had: string; endpoint: string}): Promise<Newer | {why: string; isOver?: boolean}>
}
export type KeepLogin = (about: {send: typeof fetch; withinMs: number}) => Keeper

/** Longer than a slow connection takes. The engine itself waits without a limit, and all its other requests with it. */
const WITHIN_MS = 20_000
const isForm = (input: RequestInfo | URL): input is Request =>
  input instanceof Request && input.method === 'POST' && !!input.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')

/**
 * The engine thinks that it renews its login. In truth it gets the one that's on the device, once that's newer than its own (public/sw/login.js).
 * So another one may renew it, too, such as the service worker while a phone has put this page to sleep.
 *
 * Only a refusal by the server counts as one: the engine takes that for having been signed out. Anything else is a failure to it, after which it
 * asks again. Every other request goes on as it is: WebKit loses the signal to end one if it's wrapped in another (`held` in syncBrake.ts).
 */
export const renewFromDevice = (send: typeof fetch, keepLogin: KeepLogin, saved: Promise<SavedSession>): typeof fetch => {
  const keeper = keepLogin({send, withinMs: WITHIN_MS})
  const answer = (request: Request, body: object, status = 200) => {
    const response = Response.json(body, {status})
    Object.defineProperty(response, 'url', {value: request.url}) // the engine can't do without
    return response
  }
  const renew = async (request: Request, had: string) => {
    const session = await saved
    const account = await session.accountOf(had)
    const about = {account, had, endpoint: request.url}
    let newer = await keeper.newer(about)
    if (newer.why === 'signed out' && await session.putBack()) newer = await keeper.newer(about)
    if (newer.why === undefined) {
      session.gave(newer.refresh, account)
      return answer(request, {access_token: newer.token, refresh_token: newer.refresh, token_type: 'Bearer'})
    }
    if (newer.isOver) return answer(request, {error: 'invalid_grant'}, 400)
    throw new TypeError(`The login can’t be renewed now: ${newer.why}`)
  }
  return async (input, init) => {
    if (!isForm(input)) return send(input, init)
    const given = new URLSearchParams(await input.clone().text())
    const had = given.get('refresh_token')
    return given.get('grant_type') === 'refresh_token' && had ? renew(input, had) : send(input, init)
  }
}
