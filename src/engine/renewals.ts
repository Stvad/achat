interface Renewal { of: string; refresh_token: string }

/** From what the service worker left beside the login (public/sw/login.js), if that's the one before `refresh`. */
export const renewalBefore = async (refresh: string): Promise<string | undefined> => {
  const request = indexedDB.open('achat-session', 1)
  // Not there yet: the engine makes it (savedSession.ts).
  request.onupgradeneeded = () => request.transaction!.abort()
  const answer = <T>(asked: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
    asked.onsuccess = () => resolve(asked.result)
    asked.onerror = () => reject(asked.error)
  })
  const database = await answer(request)
  try {
    const before = await answer(database.transaction('session').objectStore('session').get('before')) as Renewal | undefined
    return before?.of === refresh ? before.refresh_token : undefined
  } finally {
    database.close()
  }
}
const LOOK_MS = 2000

/**
 * The login server takes a used refresh token again for as long as nobody has used what it gave out for it, and then ends that. So a renewal
 * that arrives late, from a service worker that was ended or an achat that was closed in the middle, can end the login that came after it.
 * The engine would take that for having been signed out. But then the token before works again. This tries it, once, when the server refuses
 * the newest for good. That can't do harm: the login is over otherwise.
 */
export const rescueRenewals = (send: typeof fetch, before = renewalBefore): typeof fetch => {
  let last: Renewal | undefined
  const refreshIn = async (answer: Response) => (await answer.clone().json().catch(() => null) as {refresh_token?: unknown; error?: unknown} | null) ?? {}
  return async (input, init) => {
    const request = new Request(input, init)
    if (request.method !== 'POST' || !request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) return send(request)
    const given = new URLSearchParams(await request.clone().text())
    const token = given.get('refresh_token')
    if (given.get('grant_type') !== 'refresh_token' || !token) return send(request)
    const again = request.clone()
    const answer = await send(request)
    const said = await refreshIn(answer)
    if (answer.ok && typeof said.refresh_token === 'string') last = {of: said.refresh_token, refresh_token: token}
    if (answer.status !== 400 || said.error !== 'invalid_grant') return answer
    const older = last?.of === token ? last.refresh_token
      : await Promise.race([before(token).catch(() => undefined), new Promise<undefined>(resolve => setTimeout(resolve, LOOK_MS))])
    if (!older) return answer
    given.set('refresh_token', older)
    const rescued = await send(new Request(again.url, {method: 'POST', headers: again.headers, signal: again.signal, body: given.toString()}))
    const {refresh_token: fresh} = await refreshIn(rescued)
    if (!rescued.ok || typeof fresh !== 'string') return answer
    last = {of: fresh, refresh_token: older}
    return rescued
  }
}
