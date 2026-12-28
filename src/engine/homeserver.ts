import {isAuthServer, type AuthServer} from './oauth'

export type SignInMethod =
  | {kind: 'oauth'; homeserver: string; server: AuthServer}
  | {kind: 'password'; homeserver: string}

/** Null for any other answer. Many sites answer every address with a page of theirs. */
const getJson = async (url: string): Promise<Record<string, unknown> | null> => {
  try {
    const response = await fetch(url)
    const answer: unknown = response.ok ? await response.json() : null
    return typeof answer === 'object' ? answer as Record<string, unknown> | null : null
  } catch {
    return null
  }
}

const isLocal = (server: string) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(server)

const resolve = async (typed: string): Promise<string> => {
  const name = typed.trim().replace(/\/+$/, '')
  if (isLocal(name)) return name
  const host = name.replace(/^https?:\/\//i, '')
  const known = await getJson(`https://${host}/.well-known/matrix/client`)
  const base = (known?.['m.homeserver'] as {base_url?: unknown} | undefined)?.base_url
  return typeof base === 'string' && base.startsWith('https://') ? base.replace(/\/+$/, '') : `https://${host}`
}

/** OAuth wins whenever the server offers it, so achat doesn't handle the password at all. */
export const discoverSignIn = async (typed: string): Promise<SignInMethod> => {
  const homeserver = await resolve(typed)
  const server = await getJson(`${homeserver}/_matrix/client/v1/auth_metadata`)
  if (isAuthServer(server)) return {kind: 'oauth', homeserver, server}
  const login = await getJson(`${homeserver}/_matrix/client/v3/login`)
  if (!login) throw new Error(`Couldn’t reach a Matrix server at ${typed.trim()}.`)
  const flows = Array.isArray(login.flows) ? login.flows as ({type?: unknown} | null)[] : []
  if (flows.some(flow => flow?.type === 'm.login.password')) return {kind: 'password', homeserver}
  throw new Error('This server has no sign-in method achat supports.')
}
