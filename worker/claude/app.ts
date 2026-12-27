// How the Worker is let into GitHub: as an app of our own, which is the only one besides the lead's
// key that may merge into the main branch (docs/decisions/0009-public-repository.md).

export interface App {
  id: number
  /** The app's access to this one repository. */
  installation: number
  /** PEM, as PKCS #8. GitHub hands out PKCS #1, which `pnpm claude:setup` converts. */
  key: string
}

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')

/** Proves for a few minutes that we are the app. */
export const signApp = async ({id, key}: Pick<App, 'id' | 'key'>, now: number): Promise<string> => {
  const der = Uint8Array.from(atob(key.replace(/-----[^-]+-----|\s/g, '')), character => character.charCodeAt(0))
  const algorithm = {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'}
  const signer = await crypto.subtle.importKey('pkcs8', der, algorithm, false, ['sign'])
  const encode = (value: object) => base64url(new TextEncoder().encode(JSON.stringify(value)))
  const seconds = Math.floor(now / 1000)
  // A minute back, because GitHub refuses one from its future.
  const claim = `${encode({alg: 'RS256', typ: 'JWT'})}.${encode({iat: seconds - 60, exp: seconds + 300, iss: id})}`
  return `${claim}.${base64url(new Uint8Array(await crypto.subtle.sign(algorithm, signer, new TextEncoder().encode(claim))))}`
}

export const parseApp = (json: string): App => {
  const {id, installation, key} = JSON.parse(json) as Partial<App>
  if (!Number.isSafeInteger(id) || !Number.isSafeInteger(installation) || typeof key !== 'string') throw new Error('GITHUB_APP: needs id, installation and key')
  return {id: id!, installation: installation!, key}
}

/** What the Worker does all day. Without changing workflows, though the app may: with this, GitHub merges no pull request
 *  that would. It can still put one on a branch of its own, to see what a merge changes. */
const EVERYDAY = {contents: 'write', pull_requests: 'read', actions: 'read'}

/** Each token lasts an hour and is asked for only when needed. */
export interface Tokens {
  everyday(): Promise<string>
  /** Only for merging what the owner's passkey approved. Null if the app may not change workflows. */
  forWorkflows(): Promise<string | null>
}
/** `repository`: the only one that they're for, whatever else the app may be let into, as `owner/name`. */
export const appTokens = (app: App, api: string, repository: string): Tokens => {
  const ask = async (permissions: Record<string, string>) => {
    const response = await fetch(`${api}/app/installations/${app.installation}/access_tokens`, {
      method: 'POST', signal: AbortSignal.timeout(20_000), body: JSON.stringify({repositories: [repository.split('/')[1]], permissions}),
      headers: {Authorization: `Bearer ${await signApp(app, Date.now())}`, Accept: 'application/vnd.github+json', 'User-Agent': 'achat', 'X-GitHub-Api-Version': '2022-11-28'},
    })
    const {token} = await response.json().catch(() => ({})) as {token?: unknown}
    return {status: response.status, token: response.ok && typeof token === 'string' ? token : null}
  }
  const failure = (status: number) => new Error(`GitHub answered ${status} to our app`)
  let everyday: Promise<string> | undefined
  return {
    everyday: () => (everyday ??= ask(EVERYDAY).then(({status, token}) => token ?? Promise.reject(failure(status)))),
    forWorkflows: async () => {
      const {status, token} = await ask({...EVERYDAY, workflows: 'write'})
      if (token === null && status !== 422) throw failure(status) // it may only be busy
      return token
    },
  }
}
