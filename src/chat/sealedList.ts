import type {ChatCore} from './core'
import {askSealed, saveSealed, UnreadKey} from './sealed'

/** How long a change waits for the connection, for example when a notification has just opened achat. */
const CONNECT_MS = 10_000
/** How long it waits after a question that failed: twice as long each time, up to the longest. */
const [AGAIN_MS, LONGEST_MS] = [2_000, 60_000]
/** The same while syncing doesn't work. It asks anyway as soon as that does. */
const AGAIN_OFFLINE_MS = 600_000
const OFFLINE = 'You’re offline. Try again when achat is connected.'

export interface ListVersion {
  /** Random, and stays the same. */
  id: string
  /** One more with every change, on whichever device, to tell which of two lists is newer. */
  revision: number
}
export interface SealedList<Item> extends ListVersion {
  items: readonly Item[]
  /** Another one each time it's saved. Only where devices merge. */
  write?: string
}

/**
 * One list in the account's data, encrypted with the key that the recovery key unlocks. The server
 * can't read it, and nothing is ever saved without that key.
 *
 * The engine asks the server each time, so a change starts from what another device saved last. An
 * answer can be on its way for a while. So what was saved here counts until one has that or something
 * later: a change made to the old list would undo the one before it.
 */
export const createSealedList = <Item>(core: ChatCore, {type: TYPE, field, parseItem, inOrder, merges = false, locked}: {
  type: string
  /** What the items are called in there. */
  field: string
  /** Null for what it can't make sense of, which is left out: another version of achat may have written it. */
  parseItem: (value: unknown) => Item | null
  inOrder: (a: Item, b: Item) => number
  /** For a list whose devices each keep all they know, and put it back. Then whatever another one wrote counts, even with
   *  a lower number: it may have come last. Otherwise only what's newer does, or a change would be made to an old list. */
  merges?: boolean
  /** Said when something can't be saved without the recovery key. */
  locked: string
}) => {
  const NONE: readonly Item[] = []
  const {account, session} = core.engine.rpc
  /** Undefined while the list can't be read, null when there's none. */
  let known: SealedList<Item> | null | undefined
  /** Whether that's only a copy from this device, because the server couldn't be asked. It's shown, and nothing is ever made from it. */
  let isCopy = false
  /** How many answers were such a copy. */
  let copiesGiven = 0
  let own: SealedList<Item> | null = null
  /** What `own` was made from, and everything this device saved. Hearing of those again says nothing new. */
  let before: string | undefined
  const written = new Set<string | undefined>()
  let reads = 0
  /** Whether the last answer needs a key that this device doesn't have, or that the engine couldn't read. */
  let needsKey = false
  /** How often the engine said something about its keys. */
  let keyNews = 0
  /** How many questions failed, one after the other. */
  let failures = 0
  let isOffline = false
  let isOver = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let last: Promise<unknown> = Promise.resolve()

  const parse = (content: unknown): SealedList<Item> | null => {
    const {id, revision, write, [field]: items} = (content ?? {}) as Record<string, unknown>
    if (typeof id !== 'string' || id === '' || !Number.isSafeInteger(revision) || !Array.isArray(items)) return null
    return {id, revision: revision as number, items: items.flatMap(item => parseItem(item) ?? []).sort(inOrder), ...(merges && typeof write === 'string' && {write})}
  }
  const isLive = async () => (await session.syncStatus()).state === 'live'
  const connected = () => new Promise<boolean>(resolve => {
    const end = (live: boolean) => {
      clearTimeout(limit)
      stop()
      resolve(live)
    }
    const stop = core.engine.onEvent(event => event.type === 'sync_status' && event.state === 'live' && end(true))
    const limit = setTimeout(() => end(false), CONNECT_MS)
    void isLive().then(live => live && end(true), () => {})
  })

  type Answer = Awaited<ReturnType<typeof account.sealedData>>
  /** Asks the server, and rejects if it can't be asked. Everything that saves something goes by this. `peek` gets this device's copy then, only to show it.
   *  The engine can wait for minutes, as after sleep, and every later change waits for this one. Saving has no such limit, because nobody could say then whether it worked. */
  const ask = async (peek: (copy: Answer) => void = () => {}): Promise<Answer> => {
    const before = copiesGiven
    const answer = await askSealed(account, TYPE)
    // Also if the copy was for another question at the same time: nobody can tell which one got it.
    if (copiesGiven === before) return answer
    peek(answer)
    throw new Error(OFFLINE)
  }
  const showCopy = ({state, content}: Answer) => {
    const copy = state === 'sealed' ? parse(content) : null
    if (!copy || known !== undefined) return
    ;[known, isCopy] = [copy, true]
    void core.changed()
  }
  const fromServer = async (tellIfLocked: (isLocked: boolean) => void): Promise<{synced: SealedList<Item> | null | undefined; can_seal: boolean}> => {
    const {state, content, can_seal} = await ask(copy => {
      tellIfLocked(copy.state === 'locked')
      showCopy(copy)
    })
    tellIfLocked(state === 'locked' || !can_seal)
    if (state === 'sealed') return {synced: parse(content), can_seal}
    // One that isn't encrypted didn't come from achat. The server may have made it up.
    // And none at all counts only with a connection that works.
    return {synced: state === 'plain' && can_seal && await isLive() ? null : undefined, can_seal}
  }
  const askAgainLater = () => {
    clearTimeout(timer)
    if (failures > 0) timer = setTimeout(refresh, isOffline ? AGAIN_OFFLINE_MS : Math.min(AGAIN_MS * 2 ** (failures - 1), LONGEST_MS))
  }
  /** What counts now, and what the server has. Rejects if it can't be asked. */
  const read = async () => {
    const mine = ++reads
    const heard = keyNews
    let isLocked = false
    needsKey = false
    try {
      const {synced, can_seal} = await fromServer(is => { isLocked = is })
      const isNews = merges && synced && synced.write !== before && !written.has(synced.write)
      if (own && synced && (isNews || synced.revision >= own.revision)) own = null
      const now = synced === undefined ? undefined : own ?? synced
      // An earlier look can take longer.
      if (mine === reads) {
        ;[known, isCopy, failures] = [now, false, 0]
        void core.changed()
      }
      return {now, synced, can_seal}
    } catch (error) {
      if (error instanceof UnreadKey) isLocked = true
      if (mine === reads) failures++
      throw error
    } finally {
      // Only the newest question says what's next.
      if (mine === reads && !isOver) {
        needsKey = isLocked
        if (needsKey && heard !== keyNews) void refresh()
        else askAgainLater()
      }
    }
  }
  const refresh = () => read().catch(error => console.warn(`What’s kept as ${TYPE} couldn’t be read`, error))

  core.onDispose(core.engine.onEvent(event => {
    // While it tries, nothing has changed yet.
    if (event.type === 'sync_status' && event.state !== 'syncing') {
      const wasOffline = isOffline
      isOffline = event.state === 'offline'
      if (isOffline && !wasOffline) askAgainLater()
    }
    if (reads === 0) return
    if (event.type === 'account_data_changed' && event.event_type === TYPE) void refresh()
    // Entering the recovery key makes it readable. If that happens during a question, `read` asks once more.
    if (event.type === 'encryption_status') {
      keyNews++
      if (needsKey) void refresh()
    }
    if (event.type === 'sync_status' && event.state === 'live' && (known === undefined || isCopy || failures > 0)) {
      failures = 0
      void refresh()
    }
  }))
  core.onDispose(() => {
    isOver = true
    clearTimeout(timer)
  })
  core.onDispose(core.engine.onCopy(type => { if (type === TYPE) copiesGiven++ }))

  /** One after the other, each starting from the one before. */
  const inTurn = (act: () => Promise<void>): Promise<void> => {
    const done = last.then(act)
    last = done.catch(() => {})
    return done
  }
  /** `make` gets what's there right now, and returns what to put in its place. Null changes nothing. */
  const update = (make: (now: SealedList<Item> | null) => SealedList<Item> | null): Promise<void> =>
    inTurn(async () => {
      if (!(await connected())) throw new Error(OFFLINE)
      const {now, synced, can_seal} = await read()
      if (now === undefined) throw new Error(locked)
      const made = make(now)
      if (!made) return
      const next: SealedList<Item> = {id: made.id, revision: made.revision, items: made.items.toSorted(inOrder), ...(merges && {write: crypto.randomUUID()})}
      if (merges) {
        // Not asked for anew: what came since isn't in `next`, so it has to count as news.
        before = synced?.write
        written.add(next.write)
      }
      await saveSealed(account, TYPE, {id: next.id, revision: next.revision, ...(merges && {write: next.write}), [field]: next.items}, {can_seal}, locked)
      own = known = next
      void core.changed()
      void refresh()
    })
  const next = (now: SealedList<Item> | null, items: readonly Item[]) => ({id: now?.id ?? crypto.randomUUID(), revision: (now?.revision ?? 0) + 1, items})
  const change = (make: (now: readonly Item[]) => Item[]) => update(now => next(now, make(now?.items ?? NONE)))

  const look = () => {
    if (reads === 0) void refresh()
  }

  return {
    list: () => {
      look()
      return known === undefined ? null : known?.items ?? NONE
    },
    /** Whether `list` is only what this device had last, because the server couldn't be asked since achat started. */
    isCopy: () => isCopy,
    version: () => (known ? {id: known.id, revision: known.revision} : null),
    /** All of it. Undefined while it can't be read, null when there's none. */
    whole: () => {
      look()
      return known
    },
    prepare: () => update(now => (now ? null : next(null, NONE))),
    change,
    update,
    dropUnreadable: () => inTurn(async () => {
      const {state, can_seal} = await ask()
      if (state !== 'locked' || !can_seal) return
      await account.setData({event_type: TYPE, content: {}}) // which counts as no list
      await read()
    }),
  }
}
