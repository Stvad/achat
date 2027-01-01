// A login that runs out after some minutes, as on matrix.org. The test server's own doesn't, so the login server of the browser tests stands before it.
import {onTestFinished} from 'vitest'
// @ts-expect-error A script without types.
import * as auth from '../scripts/browser/authServer.mjs'
import {soon, tokensOnServer} from './achat.ts'
import {answerOf} from './databases.ts'
import {homeserver} from './homeserver.ts'
import {PASSWORD, post} from './shared.ts'
import {together} from './together.ts'

interface Gate {url: string; meddle: ((request: {method: string; path: string; body: string; token: string}) => Promise<{status?: number; json?: object; token?: string} | undefined>) | null}
/** Its rules, and where they're from, are in scripts/browser/authServer.mjs. */
interface AuthServer {
  renewals: number
  refusals: number
  /** The answers to renewals wait for that, once it's done. */
  hold: Promise<void> | null
  /** The next renewal is done, and nobody hears of it. */
  loseNext: boolean
  /** Requests with a login that's good wait for that, and the server doesn't know yet that it's used. */
  anyHeld: Promise<void> | null
  /** The refresh token that was given out last. */
  newest: string
  /** For these refresh tokens the server answers 502, and counts that in `busy`. */
  busyFor: ((refresh: string) => boolean) | null
  busy: number
  triedInVain: Set<number>
  expireAll(): void
}
const {CLIENT, startAuthServer} = auth as {CLIENT: string; startAuthServer(about: {gate: Gate; token: string}): AuthServer}

/** Alice's achat is signed in with a login that runs out, and Bob writes in their room. */
export const withTokens = async () => {
  const all = await together()
  const {me, phone} = all
  const {access_token: token, device_id, user_id} = await (await post(`${homeserver}/_matrix/client/v3/login`, null, {type: 'm.login.password', identifier: {type: 'm.id.user', user: me}, password: PASSWORD})).json() as Record<'access_token' | 'device_id' | 'user_id', string>
  tokensOnServer.set(phone, token)
  const gate: Gate = {url: homeserver, meddle: null}
  const server = startAuthServer({gate, token})
  const ask = (path: string, body: string, token = '', method = 'POST') => gate.meddle!({method, path, body, token})
  phone.network.between = async (request, send) => {
    const {pathname, search} = new URL(request.url)
    const told = await ask(`${pathname}${search}`, await request.clone().text(), /^Bearer (.+)/.exec(request.headers.get('authorization') ?? '')?.[1], request.method)
    if (told?.status) return Response.json(told.json ?? {}, {status: told.status})
    if (!told?.token) return send(request)
    const headers = new Headers(request.headers)
    headers.set('authorization', `Bearer ${told.token}`)
    return send(new Request(request, {headers}))
  }
  const {json} = await ask('/oauth2/token', 'grant_type=authorization_code') as {json: {access_token: string; refresh_token: string}}
  const page = phone.openPage()
  onTestFinished(page.close)
  const engine = page.achat.startEngine()
  await engine.rpc.auth.adoptOauthSession({homeserver, redirect_uri: 'https://achat.test/', client_id: CLIENT, user_id, device_id, access_token: json.access_token, refresh_token: json.refresh_token})
  await engine.stop()
  page.close()
  /** The refresh token that's on the device. */
  const kept = async () => {
    const database = await answerOf(phone.databases.open('achat-session'))
    const stored = await answerOf<Uint8Array>(database.transaction('session').objectStore('session').get('current'))
    database.close()
    return /"refresh_token":"([^"]+)"/.exec(new TextDecoder().decode(stored))![1]!
  }
  return {...all, server, kept,
    /** Somebody has given up a renewal with this refresh token, and it reaches the server only now. */
    renewLate: (refresh: string) => ask('/oauth2/token', String(new URLSearchParams({grant_type: 'refresh_token', refresh_token: refresh, client_id: CLIENT}))),
    /** Until the server has renewed it that many times since the start. */
    untilRenewed: (times: number) => soon(() => { if (server.renewals < times) throw new Error(`It was renewed ${server.renewals} times`) })}
}
