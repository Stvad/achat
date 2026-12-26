// Matrix sign-in through the server's own page (https://spec.matrix.org/latest/client-server-api/#oauth-20-api).
// Done here rather than in the engine, which keeps a pending sign-in in memory and so can't
// survive the page being left. The finished sign-in is handed to it (engine/patches/0001).

import type {Rpc} from './generated/protocol'

export interface AuthServer {
  authorization_endpoint: string
  token_endpoint: string
  registration_endpoint: string
}

export type OAuthSession = Parameters<Rpc['auth']['adoptOauthSession']>[0]

interface Pending {
  state: string
  homeserver: string
  tokenEndpoint: string
  clientId: string
  deviceId: string
  verifier: string
}

// localStorage, not sessionStorage: an installed iOS app can come back from the sign-in page
// in a fresh browsing context.
const PENDING_KEY = 'achat.oauth-pending'
export const forgetPendingOAuth = (): void => localStorage.removeItem(PENDING_KEY)
const redirectUri = () => `${location.origin}/`

export const isAuthServer = (value: unknown): value is AuthServer => {
  const server = value as Partial<AuthServer> | null
  return !!server && [server.authorization_endpoint, server.token_endpoint, server.registration_endpoint]
    .every(url => typeof url === 'string' && url.startsWith('https://'))
}

const toBase64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
const randomText = (bytes: number) => toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)))
const newDeviceId = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), byte => String.fromCharCode(65 + (byte % 26))).join('')

const readJson = async (response: Response, what: string): Promise<Record<string, unknown>> => {
  const given: unknown = await response.json().catch(() => null)
  const body = typeof given === 'object' && given !== null ? given as Record<string, unknown> : {}
  if (response.ok) return body
  const reason = [body.error_description, body.error].find(text => typeof text === 'string' && text)
  throw new Error(`${what}: ${reason ?? response.status}`)
}

/** Resolves to the page to send the person to. */
export const beginOAuth = async (homeserver: string, server: AuthServer): Promise<string> => {
  const {client_id: clientId} = await readJson(await fetch(server.registration_endpoint, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      client_name: 'achat', client_uri: redirectUri(), redirect_uris: [redirectUri()], application_type: 'web',
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none',
    }),
  }), 'The server didn’t accept achat')
  if (typeof clientId !== 'string') throw new Error('The server didn’t accept achat.')

  const [state, verifier, deviceId] = [randomText(16), randomText(48), newDeviceId()]
  const challenge = toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
  const pending: Pending = {state, homeserver, tokenEndpoint: server.token_endpoint, clientId, deviceId, verifier}
  localStorage.setItem(PENDING_KEY, JSON.stringify(pending))

  const url = new URL(server.authorization_endpoint)
  Object.entries({
    response_type: 'code', response_mode: 'fragment', client_id: clientId, redirect_uri: redirectUri(), state,
    scope: `urn:matrix:client:api:* urn:matrix:client:device:${deviceId}`, code_challenge: challenge, code_challenge_method: 'S256',
  }).forEach(([name, value]) => url.searchParams.set(name, value))
  return url.href
}

export type OAuthCallback = {state: string; code: string} | {state: string; error: string}

export const parseOAuthCallback = (hash: string): OAuthCallback | null => {
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  const state = params.get('state')
  const code = params.get('code')
  const error = params.get('error_description') ?? params.get('error')
  if (!state) return null
  if (code) return {state, code}
  return error ? {state, error} : null
}

export const completeOAuth = async (callback: OAuthCallback): Promise<OAuthSession> => {
  const pending = JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null') as Pending | null
  // Only the response to the sign-in this browser started may consume it.
  if (!pending || pending.state !== callback.state) throw new Error('That sign-in link has expired. Please try again.')
  forgetPendingOAuth()
  if ('error' in callback) throw new Error(callback.error)
  const {homeserver, tokenEndpoint, clientId, deviceId, verifier} = pending
  const tokens = await readJson(await fetch(tokenEndpoint, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code', code: callback.code, redirect_uri: redirectUri(), client_id: clientId, code_verifier: verifier,
    }),
  }), 'Signing in failed')
  const {access_token: accessToken, refresh_token: refreshToken} = tokens
  if (typeof accessToken !== 'string' || !accessToken) throw new Error('Signing in failed: the server sent no token.')
  const who = await readJson(await fetch(`${homeserver}/_matrix/client/v3/account/whoami`, {
    headers: {Authorization: `Bearer ${accessToken}`},
  }), 'Signing in failed')
  if (typeof who.user_id !== 'string' || !/^@[^:]+:./.test(who.user_id)) throw new Error('Signing in failed: the server didn’t say who you are.')
  return {
    homeserver, redirect_uri: redirectUri(), client_id: clientId, user_id: who.user_id,
    device_id: typeof who.device_id === 'string' && who.device_id ? who.device_id : deviceId,
    access_token: accessToken, refresh_token: typeof refreshToken === 'string' && refreshToken ? refreshToken : null,
  }
}
