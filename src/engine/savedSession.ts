// The engine's login, kept on this device. A refresh token works once: if the newest isn't on disk,
// or an older one is written over it, achat is signed out when it starts again.

const DATABASE = 'achat-session'
const STORE = 'session'
const KEY = 'current'
/** Beside it, for when the server ends the newest (renewals.ts). The service worker leaves one, too (public/sw/login.js). */
const BEFORE = 'before'
/** The refresh token that `of` was given out for. */
export interface Before { of: string; refresh_token: string }

/** The engine can't refresh its login or save another while it waits for an answer. */
const TELL_MS = 10_000
/** Each try gets twice as long as the one before, because the storage may only be slow. */
const FIRST_TRY_MS = 3000
/** For saving, so that it's done soon after the storage works again. Reading has nothing to be in time for. */
const LONGEST_TRY_MS = 15_000
const [FIRST_PAUSE_MS, LONGEST_PAUSE_MS] = [50, 4000]

export interface Tokens { access_token: string; refresh_token: string }
/** Signing in again can make another device. Its login isn't a newer one of this. */
interface Login extends Tokens { device_id?: string }

type Act<T> = (store: IDBObjectStore) => Pick<IDBRequest<T>, 'result'>
interface Account { account_id?: unknown; session?: {credentials?: {user?: Partial<Login>} & Partial<Login>} }
interface Registry { active_account_id?: unknown; accounts?: Account[] }

/** What's kept, as `PersistedSession` in the engine's session.rs has it. The service worker reads it, too (public/sw/login.js). */
const registryIn = (bytes: Uint8Array | undefined): Registry => {
  try {
    return bytes ? JSON.parse(new TextDecoder().decode(bytes)) as Registry : {}
  } catch {
    return {} // the engine says so itself
  }
}
const tokensOf = (account: Account | undefined) => account?.session?.credentials?.user ?? account?.session?.credentials
const activeIn = ({active_account_id: id, accounts}: Registry) => accounts?.find(({account_id}) => account_id === id)
const isWhole = (tokens: Partial<Login> | undefined): tokens is Login => typeof tokens?.access_token === 'string' && typeof tokens.refresh_token === 'string'

const open = (): Promise<IDBDatabase> => new Promise((resolve, reject) => {
  const request = indexedDB.open(DATABASE, 1)
  request.onupgradeneeded = () => request.result.createObjectStore(STORE)
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})

/** Whether this is still the only engine. One that was frozen may not know yet that another took its place. */
type IsMine = () => Promise<boolean>

/** Once `over`, it writes nothing any more, however late the browser answers. */
const tryOnce = async <T>(mode: IDBTransactionMode, act: Act<T>, isMine: IsMine, over: AbortSignal): Promise<T> => {
  const db = await open()
  try {
    if (!(await isMine())) throw new Error('Another engine took its place.')
    over.throwIfAborted()
    const transaction = db.transaction(STORE, mode, {durability: 'strict'})
    // One that's stuck would hold up all that come after it.
    over.addEventListener('abort', () => {
      try {
        transaction.abort()
      } catch {
        // It's finished, or about to be.
      }
    })
    return await new Promise<T>((resolve, reject) => {
      const request = act(transaction.objectStore(STORE))
      // On the transaction, not the request: only then is it on disk.
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = () => reject(transaction.error ?? new Error('The browser gave up.'))
    })
  } finally {
    db.close()
  }
}

/** Safari's storage now and then fails or never answers, and works again a moment later. */
const keepTrying = async <T>(mode: IDBTransactionMode, act: Act<T>, isMine: IsMine, unwanted: AbortSignal): Promise<T> => {
  for (let tries = 0; ; tries++) {
    const over = new AbortController()
    const ended = new Promise<never>((_, reject) => over.signal.addEventListener('abort', () => reject(over.signal.reason)))
    const timer = setTimeout(() => over.abort(new Error('The browser doesn’t answer.')), Math.min(FIRST_TRY_MS * 2 ** tries, mode === 'readonly' ? Infinity : LONGEST_TRY_MS))
    unwanted.addEventListener('abort', () => over.abort(unwanted.reason))
    try {
      return await Promise.race([tryOnce(mode, act, isMine, over.signal), ended])
    } catch (error) {
      console.warn('The login can’t be saved or read yet', error)
    } finally {
      clearTimeout(timer)
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(FIRST_PAUSE_MS * 2 ** tries, LONGEST_PAUSE_MS)))
    unwanted.throwIfAborted()
  }
}

const inTime = async <T>(work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The browser’s storage doesn’t work.')), TELL_MS) })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

export interface SavedSession {
  /** Null if there's none. Takes as long as the storage does: the page offers to be loaded again (App.tsx). */
  load(): Promise<Uint8Array | null>
  /** The refresh token before this one, if there's one. Rejects if the storage doesn't say. */
  before(refresh: string): Promise<string | undefined>
  /** The login on disk, if the service worker has renewed it there since this engine had `refresh` (public/sw/login.js). From then on
   *  that's this engine's, too. Rejects if the storage doesn't say. */
  newer(refresh: string): Promise<Tokens | undefined>
  /** Resolves once it's on disk. After a rejection it goes on trying, until there's a newer change. */
  save(bytes: Uint8Array): Promise<void>
  clear(): Promise<void>
  /** Resolves once the newest change is on disk, however long that takes. */
  settled(): Promise<void>
}

/** `renewals` knows the one before, and hears what's on disk (renewals.ts). */
export const createSavedSession = (isMine: IsMine, renewals?: {latest(): Before | undefined; isSaved(login: string): void}): SavedSession => {
  let newest = new AbortController()
  let saving: Promise<void> = Promise.resolve()
  /** The refresh tokens that this engine has read from the disk or saved there, and of which device. Another one on disk is from the service
   *  worker, because there's no other engine. It can only have renewed one of these, so what this engine has just got is newer than any. */
  const mine = new Map<string, string | undefined>()
  const remember = (bytes: Uint8Array | undefined) => {
    const login = tokensOf(activeIn(registryIn(bytes)))
    if (isWhole(login)) mine.set(login.refresh_token, login.device_id)
  }
  /** Those of them that the service worker has renewed. */
  const spent = new Set<string>()
  const isNewer = (onDisk: Partial<Login> | undefined, than: string): onDisk is Login =>
    isWhole(onDisk) && onDisk.refresh_token !== than && mine.has(than) && onDisk.device_id === mine.get(than) && (!mine.has(onDisk.refresh_token) || spent.has(than))
  /** With the service worker's newer login, if there's one. The engine can be about to save the one that it started with. */
  const withNewest = (bytes: Uint8Array, onDisk: Uint8Array | undefined): Uint8Array => {
    const [next, there] = [registryIn(bytes), activeIn(registryIn(onDisk))]
    const tokens = tokensOf(next.accounts?.find(({account_id}) => account_id === there?.account_id))
    const newest = tokensOf(there)
    if (!isWhole(tokens) || !isNewer(newest, tokens.refresh_token)) return bytes
    Object.assign(tokens, {access_token: newest.access_token, refresh_token: newest.refresh_token})
    return new TextEncoder().encode(JSON.stringify(next))
  }
  const change = <T>(act: Act<T>): Promise<void> => {
    // First, so that the one before can neither hold this one up nor come after it.
    newest.abort(new Error('There’s a newer one.'))
    newest = new AbortController()
    saving = keepTrying('readwrite', act, isMine, newest.signal).then(() => {})
    return inTime(saving)
  }
  const readInTime = <T>(key: string): Promise<T | undefined> => {
    const over = new AbortController()
    return inTime(keepTrying<T | undefined>('readonly', store => store.get(key), isMine, over.signal)).finally(() => over.abort())
  }
  return {
    load: async () => {
      const bytes = await keepTrying<Uint8Array | undefined>('readonly', store => store.get(KEY), isMine, new AbortController().signal)
      remember(bytes)
      return bytes ?? null
    },
    newer: async refresh => {
      const onDisk = tokensOf(activeIn(registryIn(await readInTime<Uint8Array>(KEY))))
      if (!isNewer(onDisk, refresh)) return undefined
      mine.set(onDisk.refresh_token, onDisk.device_id)
      spent.add(refresh)
      return {access_token: onDisk.access_token, refresh_token: onDisk.refresh_token}
    },
    before: async refresh => {
      const before = await readInTime<Before>(BEFORE)
      return before?.of === refresh ? before.refresh_token : undefined
    },
    save: bytes => {
      const copy = Uint8Array.from(bytes) // the engine reuses this memory
      const latest = renewals?.latest()
      const put = (store: IDBObjectStore, next: Uint8Array) => {
        const text = new TextDecoder().decode(next)
        const isOfThis = (before: Before | undefined): before is Before => !!before && text.includes(before.of)
        if (isOfThis(latest)) store.put(latest, BEFORE)
        else {
          // It could still be used, so it doesn't outlive its login.
          const kept = store.get(BEFORE) as IDBRequest<Before | undefined>
          // Without it, the login still has to be saved.
          kept.onerror = event => {
            event.preventDefault()
            event.stopPropagation()
          }
          kept.onsuccess = () => { if (kept.result && !isOfThis(kept.result)) store.delete(BEFORE) }
        }
        return store.put(next, KEY)
      }
      const refresh = tokensOf(activeIn(registryIn(copy)))?.refresh_token
      const told = change<unknown>(store => {
        // What the engine has just got is the newest, and is saved whatever is there.
        if (refresh === undefined || !mine.has(refresh)) return put(store, copy)
        // Otherwise it has to be known what's there. If that fails, so does this try.
        const reading = store.get(KEY) as IDBRequest<Uint8Array | undefined>
        reading.onsuccess = () => put(store, withNewest(copy, reading.result))
        return reading
      })
      saving.then(() => { // also when it takes longer than the engine waits
        remember(copy)
        renewals?.isSaved(new TextDecoder().decode(copy))
      }, () => {})
      return told
    },
    clear: () => change(store => {
      store.delete(BEFORE)
      return store.delete(KEY)
    }),
    settled: async () => {
      let seen
      do {
        seen = saving
        await seen.catch(() => {}) // there was a newer one
      } while (seen !== saving)
    },
  }
}
