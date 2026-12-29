// The engine's login, kept on this device. Its tokens are the device's (public/sw/login.js): the engine only gets them from there, and what it
// saves besides leaves them as they are. Only right after signing in does it know newer ones.

const DATABASE = 'achat-session'
const STORE = 'session'
const KEY = 'current'
/** Beside it, for when the server ends the newest (public/sw/login.js). */
const BEFORE = 'before'
interface Before { of: string; refresh_token: string }

/** The engine can't refresh its login or save another while it waits for an answer. */
const TELL_MS = 10_000
/** Each try gets twice as long as the one before, because the storage may only be slow. */
const FIRST_TRY_MS = 3000
/** For saving, so that it's done soon after the storage works again. Reading has nothing to be in time for. */
const LONGEST_TRY_MS = 15_000
const [FIRST_PAUSE_MS, LONGEST_PAUSE_MS] = [50, 4000]
/** So often it's worth trying again to read the login from before. If that never works, a new login still has to be saved. */
const READS = 4

type Act<T> = (store: IDBObjectStore) => IDBRequest<T>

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

interface Tokens { access_token?: string; refresh_token?: string; user_id?: string; device_id?: string }
export interface Whose { account: string; userId?: string; deviceId?: string }
interface Account { account_id: string; session?: {credentials?: Tokens & {user?: Tokens}} }
interface Stored { accounts?: Account[] }
const tokensOf = (account?: Account): Tokens | undefined => account?.session?.credentials?.user ?? account?.session?.credentials
const read = (bytes?: Uint8Array): Stored => (bytes ? JSON.parse(new TextDecoder().decode(bytes)) as Stored : {})

export interface SavedSession {
  /** Null if there's none. Takes as long as the storage does: the page offers to be loaded again (App.tsx). */
  load(): Promise<Uint8Array | null>
  /** Resolves once it's on disk. After a rejection it goes on trying, until there's a newer change. */
  save(bytes: Uint8Array): Promise<void>
  clear(): Promise<void>
  /** Resolves once the newest change is on disk, however long that takes. */
  settled(): Promise<void>
  /** Whose refresh token that is, once it's on the device. Rejects if it isn't in time, or nobody's. */
  accountOf(refresh: string): Promise<Whose>
  /** The engine has these tokens from the device. */
  gave(refresh: string, whose: Whose): void
  /** For when the browser has lost it while the engine still has it. Resolves to whether there's something to put back. */
  putBack(): Promise<boolean>
}

export const createSavedSession = (isMine: IsMine): SavedSession => {
  let newest = new AbortController()
  let saving: Promise<void> = Promise.resolve()
  /** By refresh token. One that isn't in here comes from signing in. */
  const given = new Map<string, Whose>()
  let last: Uint8Array | null = null
  const change = <T>(act: Act<T>): Promise<void> => {
    // First, so that the one before can neither hold this one up nor come after it.
    newest.abort(new Error('There’s a newer one.'))
    newest = new AbortController()
    saving = keepTrying('readwrite', act, isMine, newest.signal).then(() => {})
    return inTime(saving)
  }
  const know = (bytes: Uint8Array) => {
    last = bytes
    read(bytes).accounts?.forEach(account => {
      const {refresh_token: refresh, user_id: userId, device_id: deviceId} = tokensOf(account) ?? {}
      if (refresh) given.set(refresh, {account: account.account_id, userId, deviceId})
    })
  }
  /** What the engine has, with the tokens of what's `there`, unless its own are new. Null if somebody else has signed in there since. */
  const withTokensOf = (bytes: Uint8Array, there?: Uint8Array, before?: Before): Stored | null => {
    const [mine, theirs] = [read(bytes), read(there)]
    for (const account of mine.accounts ?? []) {
      const tokens = tokensOf(account)
      const kept = tokensOf(theirs.accounts?.find(({account_id: id}) => id === account.account_id))
      if (!tokens?.refresh_token || !kept?.refresh_token) continue
      // Or new ones were on the device already, without the browser saying so, and somebody has renewed them since.
      const isFromHere = given.has(tokens.refresh_token) || (before?.of === kept.refresh_token && before.refresh_token === tokens.refresh_token)
      if (isFromHere && (kept.user_id !== tokens.user_id || kept.device_id !== tokens.device_id)) return null
      if (isFromHere) Object.assign(tokens, {access_token: kept.access_token, refresh_token: kept.refresh_token})
    }
    return mine
  }
  const settled = async () => {
    let seen
    do {
      seen = saving
      await seen.catch(() => {}) // there was a newer one
    } while (seen !== saving)
  }
  const save = (bytes: Uint8Array, isLost = false) => {
    let reads = 0
    const told = change(store => {
      const before = store.get(BEFORE) as IDBRequest<Before | undefined>
      // Without it, the login still has to be saved.
      before.onerror = event => {
        event.preventDefault()
        event.stopPropagation()
      }
      const now = store.get(KEY) as IDBRequest<Uint8Array | undefined>
      now.onsuccess = () => {
        if (isLost && now.result) return
        const kept = before.error ? undefined : before.result
        const isNew = read(bytes).accounts?.some(account => {
          const refresh = tokensOf(account)?.refresh_token
          return refresh && !given.has(refresh)
        })
        // Or they aren't new, and somebody has renewed them since (`withTokensOf`).
        if (before.error && isNew && now.result && ++reads < READS) return now.transaction!.abort()
        const next = withTokensOf(bytes, now.result, kept)
        if (!next) return
        store.put(new TextEncoder().encode(JSON.stringify(next)), KEY)
        // It could still be used, so it doesn't outlive its login.
        if (kept && !next.accounts?.some(account => tokensOf(account)?.refresh_token === kept.of)) store.delete(BEFORE)
      }
      return now
    })
    saving.then(() => know(bytes), () => {}) // also when it takes longer than the engine waits
    return told
  }
  return {
    load: async () => {
      const bytes = await keepTrying<Uint8Array | undefined>('readonly', store => store.get(KEY), isMine, new AbortController().signal) ?? null
      if (bytes) know(bytes)
      return bytes
    },
    save: bytes => save(Uint8Array.from(bytes)), // the engine reuses this memory
    clear: () => {
      last = null
      given.clear()
      return change(store => {
        store.delete(BEFORE)
        return store.delete(KEY)
      })
    },
    settled,
    accountOf: async refresh => {
      if (!given.has(refresh)) await inTime(settled())
      const whose = given.get(refresh)
      if (!whose) throw new TypeError('This login isn’t on the device.')
      return whose
    },
    gave: (refresh, whose) => void given.set(refresh, whose),
    putBack: async () => {
      if (!last) return false
      await save(last, true)
      return true
    },
  }
}
