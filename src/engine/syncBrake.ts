/** `stuck`: the server answers, and the engine still doesn't get on, so what it has in memory or
 *  stored is in the way. Said again and again, but not while something is being sent. `failing`: syncing fails again and again, whatever the reason. `fine`: not any more. */
export type SyncState = 'stuck' | 'failing' | 'fine'

/** An engine that got on asks from a new position. One that waited for news in vain asks from the same,
 *  but only after half a minute. */
const AT_ONCE_MS = 5000
/** No server takes that long to say that there's no news. The engine gives up a connection that died after 90 seconds. */
const NO_ANSWER_MS = 60_000
/** What was open for longer and got no answer broke off because the device was asleep. */
const ASLEEP_MS = 120_000
/** Now and then one fails. */
const FREE_TRIES = 2
const FIRST_WAIT_MS = 250
const LONGEST_WAIT_MS = 15_000
const STUCK_AFTER = 4
const FAILING_AFTER = 5

interface Asked {
  position: string
  tries: number
  /** Null as long as there's no answer. */
  ended: number | null
  /** The server accepted it and waited for news, so asking the same again is what comes next. */
  waited: boolean
  /** How many answers in a row the server gave from this position. */
  answers: number
  /** Whether there was one that `hear` hasn't been told of. */
  unheard: boolean
}

/** A message or a file on its way out. */
const isSending = (pathname: string) => /\/(send\/|media\/.*upload)/.test(pathname)

const urlOf = (input: RequestInfo | URL) => new URL(input instanceof Request ? input.url : input)

/** What the engine calls the one for rooms, which brings their messages. */
const ROOMS = 'room-list'
/** Whom a sync is for: the engine has one for rooms, and one for keys. */
const connectionOf = async (request: Request): Promise<string> => {
  const body = await request.clone().json().catch(() => null) as {conn_id?: unknown} | null
  return String(body?.conn_id)
}

/**
 * Stands between the engine and the network. While the server can be reached, the engine repeats a sync
 * that failed at once, about 100 times a second, even if the server said to wait. This makes it wait
 * longer each time, and reports that it's in trouble.
 *
 * `hear` is told whether the server answers about rooms. True only once the engine asks again, because by then
 * it has worked through the answer, and is ready to wait for news: the first answers have only the newest
 * message of the newest rooms, and it asks for the rest at once.
 */
export const brakeSyncs = (send: typeof fetch, report: (state: SyncState) => void, hear: (answered: boolean) => void = () => {}): typeof fetch => {
  const last = new Map<string, Asked>()
  const failing = new Set<string>()
  let sending = 0
  /** When either connection last got on. */
  let gotOnAt = -Infinity
  const isFine = (connection: string) => {
    if (failing.delete(connection) && !failing.size) report('fine')
  }
  /** Proof that syncing works, which an answer alone isn't. Then the other connection needn't wait either. */
  const getsOn = (connection: string) => {
    gotOnAt = Date.now()
    waiting.forEach(end => end())
    isFine(connection)
  }
  const waiting = new Set<() => void>()
  const wait = (ms: number, signal: AbortSignal) => new Promise<void>(resolve => {
    if (signal.aborted) return resolve()
    const end = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', end)
      waiting.delete(end)
      resolve()
    }
    const timer = setTimeout(end, ms)
    signal.addEventListener('abort', end)
    waiting.add(end)
  })

  return async (input, init) => {
    const {pathname, searchParams} = urlOf(input)
    if (isSending(pathname)) {
      sending++
      return send(input, init).finally(() => { sending-- })
    }
    if (!pathname.endsWith('/sync')) return send(input, init)
    const request = new Request(input, init)
    const [connection, position] = [await connectionOf(request), searchParams.get('pos') ?? '']
    const before = last.get(connection)
    const isRepeated = before?.position === position && before.ended !== null
      && !before.waited && Date.now() - before.ended < AT_ONCE_MS
    const now: Asked = {position, tries: isRepeated ? before.tries + 1 : 0, ended: null, waited: false, answers: isRepeated ? before.answers : 0, unheard: false}
    last.set(connection, now)
    if (now.answers >= STUCK_AFTER && !sending) report('stuck')
    if (now.tries >= FAILING_AFTER && !failing.has(connection)) {
      failing.add(connection)
      report('failing')
    }
    if (before && before.answers > 0 && before.position !== position) getsOn(connection)
    if (connection === ROOMS && before?.unheard && Number(searchParams.get('timeout')) > 0) {
      before.unheard = false // asking again after losing the network says nothing
      hear(true)
    }
    if (now.tries > FREE_TRIES) await wait(Math.min(FIRST_WAIT_MS * 2 ** (now.tries - FREE_TRIES - 1), LONGEST_WAIT_MS), request.signal)

    const began = Date.now()
    let accepted = false
    // One that will fail can be open for as long. But if the other got on since the last failure, the server works again.
    const heldOpen = setTimeout(() => { if (gotOnAt >= (before?.ended ?? Infinity)) isFine(connection) }, AT_ONCE_MS)
    try {
      const response = await send(request)
      const isLate = Date.now() - began >= AT_ONCE_MS // here, because a large answer takes a while itself
      if (connection === ROOMS) await response.clone().arrayBuffer() // it can still break off
      accepted = now.unheard = response.ok
      now.waited = accepted && isLate
      if (now.waited) getsOn(connection)
      if (connection === ROOMS && !accepted) hear(false)
      return response
    } catch (error) {
      if (connection === ROOMS && !request.signal.aborted) hear(false)
      throw error
    } finally {
      clearTimeout(heldOpen)
      now.ended = Date.now()
      now.answers = accepted ? now.answers + 1 : 0
      const tookMs = now.ended - began
      // One that the engine gave up says nothing: it does so to ask for another room too, and when the
      // other connection failed. Nor does one that broke off while the device was asleep.
      if ((request.signal.aborted && tookMs < NO_ANSWER_MS) || (!accepted && tookMs > ASLEEP_MS)) {
        if (isRepeated) last.set(connection, {...before, ended: now.ended})
        // Without its answers, or a new position would count as getting on each time that it's asked for.
        else if (before) last.set(connection, {...before, answers: 0})
        else last.delete(connection)
      }
    }
  }
}
