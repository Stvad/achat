/** `stuck`: the server answers, and the engine still doesn't get on, so what it has in memory or
 *  stored is in the way. Said again and again, but not while something is being sent. `failing`: messages don't
 *  arrive, because the sync that brings them fails again and again, whatever the reason. `fine`: they do again. */
export type SyncState = 'stuck' | 'failing' | 'fine'

/** An engine that got on asks from a new position, or for more rooms: at a start it goes down the list in steps,
 *  and while nothing is new the position stays the same. One that didn't asks for the same again. That can take a
 *  while, because first it may ask whether the server is there at all. */
const ASKS_AGAIN_MS = 30_000
/** What the server keeps open for longer waits for news. */
const AT_ONCE_MS = 5000
/** No server takes that long to say that there's no news. */
const NO_ANSWER_MS = 60_000
/** What was open for longer and got no answer broke off because the device was asleep. */
const ASLEEP_MS = 120_000
/** Now and then one fails. */
const FREE_TRIES = 2
const FIRST_WAIT_MS = 250
const LONGEST_WAIT_MS = 15_000
/** Less, because whichever fails first ends the other. If the one for keys always went first, no messages would come. */
const LONGEST_WAIT_FOR_ROOMS_MS = 10_000
const STUCK_AFTER = 4
const FAILING_AFTER = 5

interface Asked {
  position: string
  /** How many before it, in a row, didn't get the engine any further. */
  tries: number
  /** Null as long as there's no answer. */
  ended: number | null
  /** The server kept it open to wait for news. Then asking the same again isn't asking in vain. */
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
  const fails = (connection: string) => {
    if (connection !== ROOMS || isFailing) return
    isFailing = true
    report('failing')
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
    /** Asks the server to wait for news. */
    const waits = Number(searchParams.get('timeout')) > 0
    const {connection, lastRoom} = await read(request)
    const reach = waits ? Infinity : lastRoom // it does that once it has all rooms
    const before = last.get(connection)
    const since = before?.ended == null ? Infinity : Date.now() - before.ended
    const isRepeated = before?.position === position && !before.waited && since < ASKS_AGAIN_MS
    /** Further down the list, after what was answered. Neither trouble nor proof that it's over. */
    const isStep = isRepeated && before.answers > 0 && reach > before.answered
    const now: Asked = {
      position, tries: isRepeated ? before.tries + (isStep || before.wasLeft ? 0 : 1) : 0,
      ended: null, waited: false, wasLeft: false,
      answers: isRepeated && !isStep ? before.answers : 0, answered: isRepeated && !isStep ? before.answered : 0, unheard: false,
    }
    last.set(connection, now)
    if (now.answers >= STUCK_AFTER && !sending) report('stuck')
    if (now.tries >= FAILING_AFTER) fails(connection)
    if (before && before.answers > 0 && before.position !== position) getsOn(connection, before)
    if (connection === ROOMS && before?.unheard && waits) {
      before.unheard = false // asking again after losing the network says nothing
      hear(true)
    }
    const longest = connection === ROOMS ? LONGEST_WAIT_FOR_ROOMS_MS : LONGEST_WAIT_MS
    if (now.tries > FREE_TRIES && !isStep) await wait(Math.min(FIRST_WAIT_MS * 2 ** (now.tries - FREE_TRIES - 1), longest) - since, request.signal)

    const began = Date.now()
    let [isAnswered, accepted] = [false, false]
    // One that the server keeps open until there's news has been accepted.
    const heldOpen = waits ? setTimeout(() => {
      getsOn(connection, now)
      now.waited = true
      now.tries = now.answers = now.answered = 0
    }, AT_ONCE_MS) : undefined
    // The engine would wait for ever, as long as the other connection gets answers.
    const ending = new AbortController()
    request.signal.addEventListener('abort', () => ending.abort(request.signal.reason))
    if (request.signal.aborted) ending.abort(request.signal.reason)
    const unanswered = setTimeout(() => {
      if (Date.now() - began < NO_ANSWER_MS + AT_ONCE_MS) fails(connection) // or the device was asleep
      ending.abort(new Error('The server didn’t answer'))
    }, NO_ANSWER_MS)
    try {
      const response = await send(new Request(request, {signal: ending.signal}))
      // Here, because a large answer takes a while itself.
      clearTimeout(heldOpen)
      clearTimeout(unanswered)
      if (connection === ROOMS) await response.clone().arrayBuffer() // it can still break off
      isAnswered = true
      accepted = now.unheard = response.ok
      if (connection === ROOMS && !accepted) hear(false)
      return response
    } catch (error) {
      if (connection === ROOMS && !request.signal.aborted) hear(false)
      throw error
    } finally {
      clearTimeout(heldOpen)
      clearTimeout(unanswered)
      now.ended = Date.now()
      // One that the engine gave up says nothing: it does so to ask for another room too, and when the
      // other connection failed. Nor does one that broke off while the device was asleep.
      if ((request.signal.aborted && !isAnswered) || (!accepted && now.ended - began > ASLEEP_MS)) {
        const {answers, answered} = now
        const tries = isStep && waits ? 0 : now.tries // it got through the whole list
        if (before) last.set(connection, {...before, tries, answers, answered, ended: isRepeated ? now.ended : before.ended, wasLeft: true})
        else last.delete(connection)
      } else {
        now.answers = accepted ? now.answers + 1 : 0
        now.answered = accepted ? Math.max(now.answered, reach) : 0
      }
    }
  }
}
