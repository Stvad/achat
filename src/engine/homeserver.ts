import {isAuthServer, type AuthServer} from './oauth'

export type SignInMethod =
  | {kind: 'oauth'; homeserver: string; server: AuthServer}
  | {kind: 'password'; homeserver: string}

/** Null for any other answer. Many sites answer every address with a page of theirs. */
const readJson = async (response: Response): Promise<Record<string, unknown> | null> => {
  const answer: unknown = response.ok ? await response.json().catch(() => null) : null
  return typeof answer === 'object' ? answer as Record<string, unknown> | null : null
}

const getJson = async (url: string) => fetch(url).then(readJson).catch(() => null)

const isLocal = (server: string) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(server)

const resolve = async (typed: string): Promise<string> => {
  const name = typed.trim().replace(/\/+$/, '')
  if (isLocal(name)) return name
  const host = name.replace(/^https?:\/\//i, '')
  const known = await getJson(`https://${host}/.well-known/matrix/client`)
  const base = (known?.['m.homeserver'] as {base_url?: unknown} | undefined)?.base_url
  return typeof base === 'string' && base.startsWith('https://') ? base.replace(/\/+$/, '') : `https://${host}`
}

const metadataOf = (homeserver: string) => `${homeserver.replace(/\/+$/, '')}/_matrix/client/v1/auth_metadata`

/** What the server's page for an account can be opened for (https://spec.matrix.org/latest/client-server-api/#account-management-url-discovery).
 *  Empty if the server says nothing about it. Rejects if it gave no answer. */
export const readAccountActions = async (homeserver: string): Promise<readonly unknown[]> => {
  const metadata = await readJson(await fetch(metadataOf(homeserver)))
  if (!metadata) throw new Error('The server didn’t say how to sign in.')
  const actions = metadata.account_management_actions_supported
  return Array.isArray(actions) ? actions : []
}

/** OAuth wins whenever the server offers it, so achat doesn't handle the password at all. */
export const discoverSignIn = async (typed: string): Promise<SignInMethod> => {
  const unreachable = `Couldn’t reach a Matrix server at ${typed.trim()}.`
  const homeserver = await resolve(typed)
  // A server that's in trouble hasn't said that it has no OAuth. Taken for that, it would have people type their password here.
  const metadata = await fetch(metadataOf(homeserver)).catch(() => null)
  if (!metadata || metadata.status === 429 || metadata.status >= 500) throw new Error(unreachable)
  const server = await readJson(metadata)
  if (isAuthServer(server)) return {kind: 'oauth', homeserver, server}
  const login = await getJson(`${homeserver}/_matrix/client/v3/login`)
  if (!login) throw new Error(unreachable)
  const flows = Array.isArray(login.flows) ? login.flows as ({type?: unknown} | null)[] : []
  if (flows.some(flow => flow?.type === 'm.login.password')) return {kind: 'password', homeserver}
  throw new Error('This server has no sign-in method achat supports.')
}
