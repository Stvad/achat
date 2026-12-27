/** `stuck`: the server answers, and the engine still doesn't get on, so what it has in memory or
 *  stored is in the way. Said again and again, but not while something is being sent. `failing`: messages don't
 *  arrive, because the sync that brings them fails again and again, whatever the reason. `fine`: they do again. */
export type SyncState = 'stuck' | 'failing' | 'fine'

/** An engine that got on asks from a new position, or for more rooms: at a start it goes down the list in steps,
 *  and while nothing is new the position stays the same. One that waited for news in vain asks for the same, but
 *  only after half a minute. */
const AT_ONCE_MS = 5000
/** After a failure it may first ask whether the server is there at all, and that can take a while. */
const TRIES_AGAIN_MS = 30_000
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
  /** How many before it, in a row, didn't get the engine any further. */
  tries: number
  /** Null as long as there's no answer. */
  ended: number | null
  /** The server waited for news, but there was none. Asking the same again is what comes next. */
  waited: boolean
  /** Something asked after this one was given up by the engine. */
  wasLeft: boolean
  /** How many answers in a row the server gave from this position, and none for more rooms than before. */
  answers: number
  /** How far down the list of rooms those answers go. After a failure the engine begins with the first ones again. */
  answered: number
  /** Whether there was one that `hear` hasn't been told of. */
  unheard: boolean
}

/** A message or a file on its way out. */
const isSending = (pathname: string) => /\/(send\/|media\/.*upload)/.test(pathname)

const urlOf = (input: RequestInfo | URL) => new URL(input instanceof Request ? input.url : input)

/** What the engine calls the one for rooms, which brings their messages. */
const ROOMS = 'room-list'
/** Whom a sync is for (the engine has one for rooms, and one for keys), and the last room that it wants to know about. */
const read = async (request: Request): Promise<{connection: string; lastRoom: number}> => {
  const body = await request.clone().json().catch(() => null) as {conn_id?: unknown; lists?: Record<string, {ranges?: ([number, number] | null)[] | null} | null> | null} | null
  const ends = Object.values(body?.lists ?? {}).flatMap(list => list?.ranges ?? []).map(range => range?.[1])
  return {connection: String(body?.conn_id), lastRoom: Math.max(0, ...ends.filter(end => typeof end === 'number'))}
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
  let isFailing = false
  let sending = 0
  /** Proof that syncing works, which an answer alone isn't. If it failed for a while before, the other connection needn't wait either. */
  const getsOn = (connection: string, {tries}: Asked) => {
    if (tries > FREE_TRIES) waiting.forEach(end => end())
    if (connection !== ROOMS || !isFailing) return
    isFailing = false
    report('fine')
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
    /** Asks the server to wait for news. The engine does that for rooms only once it got an answer for all of them. */
    const waits = Number(searchParams.get('timeout')) > 0
    const {connection, lastRoom} = await read(request)
    const reach = lastRoom + (waits ? 0.5 : 0) // waiting for news is the last step
    const before = last.get(connection)
    const since = before?.ended == null ? Infinity : Date.now() - before.ended
    const isRepeated = before?.position === position && !before.waited
      && since < (before.answers > 0 ? AT_ONCE_MS : TRIES_AGAIN_MS)
    /** Further down the list, after what was answered. Neither trouble nor proof that it's over. */
    const isStep = isRepeated && before.answers > 0 && reach > before.answered
    const now: Asked = {
      position, tries: isRepeated ? before.tries + (isStep || before.wasLeft ? 0 : 1) : 0,
      ended: null, waited: false, wasLeft: false,
      answers: isRepeated && !isStep ? before.answers : 0, answered: isRepeated ? before.answered : 0, unheard: false,
    }
    last.set(connection, now)
    if (now.answers >= STUCK_AFTER && !sending) report('stuck')
    if (connection === ROOMS && now.tries >= FAILING_AFTER && !isFailing) {
      isFailing = true
      report('failing')
    }
    if (before && before.answers > 0 && before.position !== position) getsOn(connection, before)
    if (connection === ROOMS && before?.unheard && waits) {
      before.unheard = false // asking again after losing the network says nothing
      hear(true)
    }
    if (now.tries > FREE_TRIES && !isStep) await wait(Math.min(FIRST_WAIT_MS * 2 ** (now.tries - FREE_TRIES - 1), LONGEST_WAIT_MS) - since, request.signal)

    const began = Date.now()
    let [isAnswered, accepted] = [false, false]
    // One that the server keeps open until there's news has been accepted.
    const heldOpen = waits ? setTimeout(() => {
      getsOn(connection, now)
      now.tries = 0
    }, AT_ONCE_MS) : undefined
    try {
      const response = await send(request)
      const isLate = Date.now() - began >= AT_ONCE_MS // here, because a large answer takes a while itself
      if (connection === ROOMS) await response.clone().arrayBuffer() // it can still break off
      isAnswered = true
      accepted = now.unheard = response.ok
      now.waited = accepted && waits && isLate
      if (now.waited) getsOn(connection, now)
      if (connection === ROOMS && !accepted) hear(false)
      return response
    } catch (error) {
      if (connection === ROOMS && !request.signal.aborted) hear(false)
      throw error
    } finally {
      clearTimeout(heldOpen)
      now.ended = Date.now()
      now.answers = accepted ? now.answers + 1 : 0
      now.answered = accepted ? Math.max(now.answered, reach) : 0
      const tookMs = now.ended - began
      // One that the engine gave up says nothing: it does so to ask for another room too, and when the
      // other connection failed. Nor does one that broke off while the device was asleep.
      if ((request.signal.aborted && !isAnswered && tookMs < NO_ANSWER_MS) || (!accepted && tookMs > ASLEEP_MS)) {
        // Without its answers, or a new position would count as getting on each time that it's asked for.
        if (before) last.set(connection, {...before, tries: now.tries, answers: 0, answered: 0, ended: isRepeated ? now.ended : before.ended, wasLeft: true})
        else last.delete(connection)
      }
    }
  }
}
