/** The refresh token before the one that it's `of`. As the service worker leaves it, too (public/sw/login.js). */
interface Before { of: string; refresh_token: string }

const [DATABASE, STORE, BEFORE] = ['achat-session', 'session', 'before']
/** Undefined if there's no login on this device yet: the engine makes the database (savedSession.ts). */
const withStore = async <T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> => {
  const answer = <A>(request: IDBRequest<A>) => new Promise<A>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  let isNew = false
  const opening = indexedDB.open(DATABASE, 1)
  opening.onupgradeneeded = () => {
    isNew = true
    opening.transaction!.abort()
  }
  const database = await answer(opening).catch(error => {
    if (isNew) return undefined
    throw error
  })
  if (!database) return undefined
  try {
    const transaction = database.transaction(STORE, mode, {durability: 'strict'})
    const done = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error ?? new Error('The browser gave up.'))
    })
    const [result] = await Promise.all([answer(act(transaction.objectStore(STORE))), done])
    return result
  } finally {
    database.close()
  }
}
export const kept = {
  /** Rejects if the storage fails. */
  before: async (refresh: string): Promise<string | undefined> => {
    const before = await withStore('readonly', store => store.get(BEFORE) as IDBRequest<Before | undefined>)
    return before?.of === refresh ? before.refresh_token : undefined
  },
  keep: async (before: Before): Promise<void> => { await withStore('readwrite', store => store.put(before, BEFORE)) },
}

/** Storage can fail, or never answer. */
const STORAGE_MS = 3000
const inTime = async <T>(work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The browser’s storage doesn’t answer.')), STORAGE_MS) })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}
const isForm = (input: RequestInfo | URL): input is Request =>
  input instanceof Request && input.method === 'POST' && !!input.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')
interface Said { refresh_token?: unknown; error?: unknown }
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
 */
export const rescueRenewals = (send: typeof fetch, storage = kept): typeof fetch => {
  let last: Before | undefined
  const underway = new Set<Request>()
  const renew = async (request: Request, given: URLSearchParams, token: string) => {
    const again = request.clone()
    underway.add(again)
    try {
      const answer = await send(request)
      const said = await saidIn(answer)
      if (answer.ok && typeof said.refresh_token === 'string') await noteBefore({of: said.refresh_token, refresh_token: token})
      if (!isRefusal(answer, said)) return answer
      const older = last?.of === token ? last.refresh_token : await inTime(storage.before(token))
      if (!older) return answer
      given.set('refresh_token', older)
      const second = new Request(again.url, {method: 'POST', headers: again.headers, signal: again.signal, body: given.toString()})
      underway.add(second)
      try {
        const rescued = await send(second)
        const saidThen = await saidIn(rescued)
        if (rescued.ok && typeof saidThen.refresh_token === 'string') await noteBefore({of: saidThen.refresh_token, refresh_token: older})
        return isRefusal(rescued, saidThen) ? answer : rescued
      } finally {
        underway.delete(second)
      }
    } finally {
      underway.delete(again)
    }
  }
  const noteBefore = async (before: Before) => {
    last = before
    await inTime(storage.keep(before)).catch(error => console.warn('What came before the login can’t be kept', error))
  }
  return async (input, init) => {
    if (!isForm(input)) return send(input, init)
    const given = new URLSearchParams(await input.clone().text())
    const token = given.get('refresh_token')
    return given.get('grant_type') === 'refresh_token' && token ? renew(input, given, token) : send(input, init)
  }
}
