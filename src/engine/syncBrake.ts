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
  /** The last room it wants to know about, the furthest from this position. */
  reach: number
  /** How many times in a row it asked without getting any further. */
  tries: number
  /** Null as long as there's no answer. */
  ended: number | null
  tookMs: number
  /** How many answers in a row the server gave from this position, and none for more rooms than before. */
  answers: number
  /** The furthest `reach` that got one of those answers. After a failure the engine begins with the first rooms again. */
  answered: number
  /** Whether there was one that `hear` hasn't been told of. */
  unheard: boolean
  /** Whether the server could be reached the last time, whatever it said. */
  isAnswered: boolean
}

/** A message or a file on its way out. */
const isSending = (pathname: string) => /\/(send\/|media\/.*upload)/.test(pathname)

const urlOf = (input: RequestInfo | URL) => new URL(input instanceof Request ? input.url : input)

/** What the engine calls the one for rooms, which brings their messages. */
const ROOMS = 'room-list'
/** Whom a sync is for (the engine has one for rooms, and one for keys), and how far down the list of rooms it goes. */
const read = async (request: Request): Promise<{connection: string; reach: number}> => {
  const body = await request.clone().json().catch(() => null) as {conn_id?: unknown; lists?: Record<string, {ranges?: ([number, number] | null)[] | null} | null> | null} | null
  const ends = Object.values(body?.lists ?? {}).flatMap(list => list?.ranges ?? []).map(range => range?.[1])
  return {connection: String(body?.conn_id), reach: Math.max(0, ...ends.filter(end => typeof end === 'number'))}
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
  /** Proof that syncing works, which an answer alone isn't. Then the other connection needn't wait either. */
  const getsOn = (connection: string) => {
    waiting.forEach(end => end())
    if (!failing.size) return
    failing.delete(connection)
    // The others only lacked a network, and there is one again. They'd prove it later: the server keeps them open.
    failing.forEach(other => { if (!last.get(other)?.isAnswered) failing.delete(other) })
    if (!failing.size) report('fine')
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
    const isRepeated = before?.position === position && reach <= before.reach && before.ended !== null
      && before.tookMs < AT_ONCE_MS && Date.now() - before.ended < AT_ONCE_MS
    /** The next step down the list, after one that was answered. */
    const isNextStep = isRepeated && before.answers > 0 && reach > before.answered
    const now: Asked = {
      position, reach: isRepeated ? before.reach : reach, tries: isRepeated ? before.tries + (isNextStep ? 0 : 1) : 0, ended: null, tookMs: 0,
      answers: isRepeated && reach <= before.answered ? before.answers : 0, answered: isRepeated ? before.answered : 0, unheard: false,
      isAnswered: isRepeated && before.isAnswered,
    }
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
    if (now.tries > FREE_TRIES && !isNextStep) await wait(Math.min(FIRST_WAIT_MS * 2 ** (now.tries - FREE_TRIES - 1), LONGEST_WAIT_MS), request.signal)

    const began = Date.now()
    // One that the server keeps open until there's news has been accepted.
    const heldOpen = setTimeout(getsOn, AT_ONCE_MS, connection)
    try {
      const response = await send(request)
      if (connection === ROOMS) await response.clone().arrayBuffer() // it can still break off
      now.answers = response.ok ? now.answers + 1 : 0
      now.answered = response.ok ? Math.max(now.answered, reach) : 0
      now.unheard = response.ok
      now.isAnswered = true
      if (connection === ROOMS && !response.ok) hear(false)
      return response
    } catch (error) {
      now.isAnswered = false
      if (connection === ROOMS && !request.signal.aborted) hear(false)
      throw error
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
