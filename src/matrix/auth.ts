import {AutoDiscovery, createClient, OAuth2, type ValidatedAuthMetadata} from 'matrix-js-sdk'
import type {Session} from './session'

export type SignInMethod =
  | {kind: 'oauth'; homeserverUrl: string; metadata: ValidatedAuthMetadata}
  | {kind: 'password'; homeserverUrl: string}

const isLocalUrl = (server: string) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(server)

export const resolveHomeserver = async (server: string): Promise<string> => {
  const name = server.trim().replace(/\/+$/, '')
  if (isLocalUrl(name)) return name
  const config = await AutoDiscovery.findClientConfig(name.replace(/^https:\/\//, ''))
  const homeserver = config['m.homeserver']
  if (homeserver.state !== AutoDiscovery.SUCCESS || !homeserver.base_url)
    throw new Error(`Couldn’t find a Matrix server at ${name}.`)
  return homeserver.base_url
}

/** OAuth wins whenever the server offers it, so achat doesn't handle the password at all. */
export const discoverSignIn = async (server: string): Promise<SignInMethod> => {
  const homeserverUrl = await resolveHomeserver(server)
  const client = createClient({baseUrl: homeserverUrl})
  try {
    return {kind: 'oauth', homeserverUrl, metadata: await client.getAuthMetadata()}
  } catch {
    const {flows} = await client.loginFlows()
    if (flows.some(flow => flow.type === 'm.login.password')) return {kind: 'password', homeserverUrl}
    throw new Error('This server has no sign-in method achat supports.')
  }
}

export const signInWithPassword = async (homeserverUrl: string, user: string, password: string): Promise<Session> => {
  const result = await createClient({baseUrl: homeserverUrl}).loginRequest({
    type: 'm.login.password',
    identifier: {type: 'm.id.user', user},
    password,
    initial_device_display_name: 'achat',
  })
  return {
    homeserverUrl,
    userId: result.user_id,
    deviceId: result.device_id,
    accessToken: result.access_token,
    refreshToken: result.refresh_token,
  }
}

interface PendingOAuth {
  state: string
  homeserverUrl: string
  metadata: ValidatedAuthMetadata
  clientId: string
  deviceId: string
  codeVerifier: string
}

// localStorage, not sessionStorage: an installed iOS app can come back from the sign-in page
// in a fresh browsing context.
const PENDING_KEY = 'achat.oauth-pending'
const redirectUri = () => `${location.origin}/`

export const beginOAuth = async ({homeserverUrl, metadata}: Extract<SignInMethod, {kind: 'oauth'}>): Promise<string> => {
  const clientId = await OAuth2.registerClient(metadata, {
    client_name: 'achat',
    client_uri: redirectUri(),
    redirect_uris: [redirectUri()],
    application_type: 'web',
  })
  const oauth = new OAuth2(metadata, {clientId})
  const state = crypto.randomUUID()
  const url = await oauth.generateAuthorizationCodeGrantUrl(state, redirectUri())
  const {deviceId, codeVerifier} = oauth.context
  const pending: PendingOAuth = {state, homeserverUrl, metadata, clientId, deviceId, codeVerifier}
  localStorage.setItem(PENDING_KEY, JSON.stringify(pending))
  return url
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

export const completeOAuth = async (callback: OAuthCallback): Promise<Session> => {
  const pending = JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null') as PendingOAuth | null
  // Only the response to the sign-in this browser started may consume it.
  if (!pending || pending.state !== callback.state) throw new Error('That sign-in link has expired. Please try again.')
  localStorage.removeItem(PENDING_KEY)
  if ('error' in callback) throw new Error(callback.error)
  const {homeserverUrl, metadata, clientId, deviceId, codeVerifier} = pending
  const oauth = new OAuth2(metadata, {clientId, deviceId, codeVerifier})
  const tokens = await oauth.completeAuthorizationCodeGrant(callback.code, redirectUri())
  const who = await createClient({baseUrl: homeserverUrl, accessToken: tokens.access_token}).whoami()
  return {
    homeserverUrl,
    userId: who.user_id,
    deviceId: who.device_id ?? deviceId,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    oauthClientId: clientId,
  }
}
