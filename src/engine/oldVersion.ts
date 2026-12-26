// What achat left on a device while it ran on matrix-js-sdk: a login, messages and keys.
// Delete this file once every device has moved to the engine.
import {deleteDatabases} from './databases'

interface OldSession {
  homeserverUrl: string
  userId: string
  accessToken: string
  refreshToken?: string
  oauthClientId?: string
}

const SESSION_KEY = 'achat.session'
const ANSWER_MS = 5000

const readSession = (): OldSession | null => {
  try {
    const saved = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as Partial<OldSession> | null
    return saved?.homeserverUrl && saved.userId && saved.accessToken ? saved as OldSession : null
  } catch {
    return null
  }
}

const ask = (url: string, init: RequestInit = {}): Promise<Response> => fetch(url, {...init, signal: AbortSignal.timeout(ANSWER_MS)})

const accepted = (response: Response): Response => {
  if (!response.ok) throw new Error(`The server answered ${response.status}`)
  return response
}

const logOut = async (homeserverUrl: string, accessToken: string): Promise<void> => {
  const response = await ask(`${homeserverUrl}/_matrix/client/v3/logout`, {method: 'POST', headers: {Authorization: `Bearer ${accessToken}`}})
  const refusal = response.ok ? null : await response.json().catch(() => null) as {errcode?: string; soft_logout?: boolean} | null
  // The server no longer knows the session, which is what we're after. A soft logout is only an expired token.
  if (refusal?.errcode === 'M_UNKNOWN_TOKEN' && !refusal.soft_logout) return
  accepted(response)
}

/** Rejects unless the session is over. */
const endSession = async ({homeserverUrl, accessToken, refreshToken, oauthClientId}: OldSession): Promise<void> => {
  if (!oauthClientId) return logOut(homeserverUrl, accessToken)
  const metadata = await accepted(await ask(`${homeserverUrl}/_matrix/client/v1/auth_metadata`)).json() as {revocation_endpoint?: string}
  if (!metadata.revocation_endpoint) throw new Error('The server names no way to end the old session')
  // The refresh token, because the access token has most likely expired.
  const token = refreshToken ? {token: refreshToken, token_type_hint: 'refresh_token'} : {token: accessToken, token_type_hint: 'access_token'}
  accepted(await ask(metadata.revocation_endpoint, {method: 'POST', body: new URLSearchParams({...token, client_id: oauthClientId})}))
}

const isOldDatabase = (name: string, owner = '') =>
  [`matrix-js-sdk:achat-sync:${owner}`, `achat-crypto:${owner}`].some(start => name.startsWith(start))

const eraseLogin = (): void => {
  Object.keys(localStorage)
    .filter(key => key === SESSION_KEY || /^(mx_pending_events_|mxjssdk_memory_)/.test(key))
    .forEach(key => localStorage.removeItem(key))
}

/** Whose messages and keys it may have here. */
export const ownersOfOldVersion = async (): Promise<string[]> => [
  ...(await indexedDB.databases()).flatMap(({name}) => /^(?:matrix-js-sdk:achat-sync|achat-crypto):(@.+?):[^:]*(?:::.*)?$/.exec(name ?? '')?.[1] ?? []),
  ...[readSession()?.userId ?? []].flat(),
]

export const hasOldVersion = async (userId: string): Promise<boolean> =>
  readSession()?.userId === userId || (await indexedDB.databases()).some(({name}) => isOldDatabase(name ?? '', `${userId}:`))

/**
 * Ends this account's old session and erases what it kept. Only when the person asks: the old
 * database may hold the only copy of keys that never reached the backup, and nothing here can tell.
 */
export const retireOldVersion = async (userId: string): Promise<void> => {
  const session = readSession()
  if (session && session.userId !== userId) return
  if (session) await endSession(session)
  // The login last, because without it nothing would try again.
  await deleteDatabases(name => isOldDatabase(name, `${userId}:`))
  eraseLogin()
}

/** Erases all of it, whether or not the server can be told. */
export const eraseOldVersion = async (): Promise<void> => {
  const session = readSession()
  eraseLogin()
  if (session) await endSession(session).catch(error => console.warn('The old session was not ended', error))
  await deleteDatabases(name => isOldDatabase(name))
}
