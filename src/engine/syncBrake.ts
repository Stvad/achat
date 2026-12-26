/** `stuck`: the server answers, and the engine still doesn't get on, so what it has in memory or
 *  stored is in the way. Said again and again, but not while something is being sent. `failing`: syncing fails again and again, whatever the reason. `fine`: not any more. */
export type SyncState = 'stuck' | 'failing' | 'fine'

/** An engine that got on asks from a new position, or for more rooms: at a start it goes down the list in steps,
 *  and while nothing is new the position stays the same. One that waited for news in vain asks for the same, but
 *  only after half a minute. */
const AT_ONCE_MS = 5000
/** Now and then one fails. */
const FREE_TRIES = 2
const FIRST_WAIT_MS = 250
const LONGEST_WAIT_MS = 15_000
const STUCK_AFTER = 4
const FAILING_AFTER = 5

interface Asked {
  position: string
  /** The last room it wants to know about. */
  reach: number
  tries: number
  /** Null as long as there's no answer. */
  ended: number | null
  tookMs: number
  /** How many answers in a row the server gave from this position. */
  answers: number
}

/** A message or a file on its way out. */
const isSending = (pathname: string) => /\/(send\/|media\/.*upload)/.test(pathname)

const urlOf = (input: RequestInfo | URL) => new URL(input instanceof Request ? input.url : input)

/** Whom a sync is for (the engine has one for rooms, and one for keys), and how far down the list of rooms it goes. */
const read = async (request: Request): Promise<{connection: string; reach: number}> => {
  const body = await request.clone().json().catch(() => null) as {conn_id?: unknown; lists?: Record<string, {ranges?: [number, number][]}>} | null
  return {connection: String(body?.conn_id), reach: Math.max(0, ...Object.values(body?.lists ?? {}).flatMap(({ranges = []}) => ranges.map(([, last]) => last)))}
}

/**
 * Stands between the engine and the network. While the server can be reached, the engine repeats a sync
 * that failed at once, about 100 times a second, even if the server said to wait. This makes it wait
 * longer each time, and reports that it's in trouble.
 */
export const brakeSyncs = (send: typeof fetch, report: (state: SyncState) => void): typeof fetch => {
  const last = new Map<string, Asked>()
  const failing = new Set<string>()
  let sending = 0
  /** Proof that syncing works, which an answer alone isn't. Then the other connection needn't wait either. */
  const getsOn = (connection: string) => {
    waiting.forEach(end => end())
    if (failing.delete(connection) && !failing.size) report('fine')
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
    const position = searchParams.get('pos') ?? ''
    const {connection, reach} = await read(request)
    const before = last.get(connection)
    const gotOn = before !== undefined && (before.position !== position || reach > before.reach)
    const isRepeated = before !== undefined && !gotOn && before.ended !== null
      && before.tookMs < AT_ONCE_MS && Date.now() - before.ended < AT_ONCE_MS
    const now: Asked = {position, reach: isRepeated ? before.reach : reach, tries: isRepeated ? before.tries + 1 : 0, ended: null, tookMs: 0, answers: isRepeated ? before.answers : 0}
    last.set(connection, now)
    if (now.answers >= STUCK_AFTER && !sending) report('stuck')
    if (now.tries >= FAILING_AFTER && !failing.has(connection)) {
      failing.add(connection)
      report('failing')
    }
    if (gotOn && before.answers > 0) getsOn(connection)
    if (now.tries > FREE_TRIES) await wait(Math.min(FIRST_WAIT_MS * 2 ** (now.tries - FREE_TRIES - 1), LONGEST_WAIT_MS), request.signal)

    const began = Date.now()
    // One that the server keeps open until there's news has been accepted.
    const heldOpen = setTimeout(getsOn, AT_ONCE_MS, connection)
    try {
      const response = await send(request)
      now.answers = response.ok ? now.answers + 1 : 0
      return response
    } finally {
      clearTimeout(heldOpen)
      now.ended = Date.now()
      now.tookMs = now.ended - began
      // One that the engine gave up says nothing: it does so to ask for another room too, and when the
      // other connection failed.
      if (request.signal.aborted) {
        if (before) last.set(connection, {...before, ended: before.ended && now.ended})
        else last.delete(connection)
      }
    }
  }
}
