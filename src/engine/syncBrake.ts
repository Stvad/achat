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
const STUCK_AFTER = 4
const FAILING_AFTER = 5

interface Asked {
  /** Empty when it began anew. */
  position: string
  reach: number
  /** How many before it, in a row, didn't get the engine any further. */
  tries: number
  /** Null as long as there's no answer. */
  ended: number | null
  /** Something asked after this one was given up by the engine. */
  wasLeft: boolean
  accepted: boolean
  /** The same since the server refused last. */
  repeats: number
  /** Whether there was one that `hear` hasn't been told of. */
  unheard: boolean
}

/** Milliseconds that have passed. The device's clock can be set back, and the other one can leave out sleep. */
const createClock = () => {
  let [passed, date, steady] = [0, Date.now(), performance.now()]
  return () => {
    const [newDate, newSteady] = [Date.now(), performance.now()]
    passed += Math.max(newDate - date, newSteady - steady)
    ;[date, steady] = [newDate, newSteady]
    return passed
  }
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
  const now = createClock()
  const last = new Map<string, Asked>()
  let isFailing = false
  let sending = 0
  /** Since when rooms are asked for without any answer, whatever became of that. */
  let unansweredSince: number | null = null
  /** Rooms are asked for, and the sync for them hasn't got on yet. */
  let isLoading = false
  /** Proof that syncing works, which an answer alone isn't. If it failed for a while before, the other connection needn't wait either. */
  const getsOn = (connection: string, {tries}: Asked) => {
    if (tries > FREE_TRIES) waiting.forEach(end => end())
    if (connection !== ROOMS) return
    isLoading = false
    waitingForRooms.forEach(end => end())
    if (isFailing) report('fine')
    isFailing = false
  }
  const fails = (connection: string) => {
    if (connection !== ROOMS || isFailing) return
    isFailing = true
    report('failing')
  }
  const waiting = new Set<() => void>()
  const waitingForRooms = new Set<() => void>()
  const wait = (ms: number, signal: AbortSignal, waiting: Set<() => void>) => new Promise<void>(resolve => {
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
    const since = before?.ended == null ? Infinity : now() - before.ended
    // The first answer always brings a position, so getting one proves nothing.
    const isRepeated = !!before && (before.position === position || !before.position || !position) && since < ASKS_AGAIN_MS
    /** Further than what was answered: down the list, or from the position it brought. Neither trouble nor proof that it's over. */
    const isStep = isRepeated && before.accepted && (reach > before.reach || before.position !== position)
    /** After what was given up it has to ask again. */
    const isInVain = isRepeated && !isStep && !before.wasLeft
    const asked: Asked = {
      position, reach, tries: isRepeated ? before.tries + Number(isInVain) : 0, repeats: isRepeated ? before.repeats + Number(isInVain) : 0,
      ended: null, wasLeft: false, accepted: false, unheard: false,
    }
    last.set(connection, asked)
    if (isInVain && asked.repeats >= STUCK_AFTER && !sending) report('stuck')
    if (asked.tries >= FAILING_AFTER) fails(connection)
    if (before?.position && before.accepted && before.position !== position) getsOn(connection, before)
    if (connection === ROOMS && before?.unheard && waits) {
      before.unheard = false // asking again after losing the network says nothing
      hear(true)
    }
    if (connection === ROOMS && !waits) {
      isLoading = true
      if (before && since > ASLEEP_MS) unansweredSince = null
      unansweredSince ??= now()
      if (now() - unansweredSince >= NO_ANSWER_MS) fails(connection)
    }
    if (asked.tries > FREE_TRIES && !isStep) {
      await wait(Math.min(FIRST_WAIT_MS * 2 ** (asked.tries - FREE_TRIES - 1), LONGEST_WAIT_MS) - since, request.signal, waiting)
      // If it fails, the engine gives up the one for rooms too. With a slow server no messages would ever come.
      if (connection !== ROOMS && isLoading) await wait(NO_ANSWER_MS, request.signal, waitingForRooms)
    }

    const began = now()
    let isAnswered = false
    const waitedForNews = () => {
      getsOn(connection, asked)
      asked.tries = asked.repeats = 0
    }
    // One for rooms that the server keeps open has been accepted, because it asks to wait only after an answer for all of
    // them. One for keys always asks for that, so it can as well be about to fail.
    const heldOpen = waits && connection === ROOMS ? setTimeout(waitedForNews, AT_ONCE_MS) : undefined
    // The engine would wait for ever, as long as the other connection gets answers.
    const ending = new AbortController()
    request.signal.addEventListener('abort', () => ending.abort(request.signal.reason))
    if (request.signal.aborted) ending.abort(request.signal.reason)
    const wasAsleep = (ms: number) => now() - began > ms + AT_ONCE_MS
    const tooLongMs = Math.max(AT_ONCE_MS, NO_ANSWER_MS - (began - (unansweredSince ?? began)))
    const tooLong = connection === ROOMS ? setTimeout(() => { if (!wasAsleep(tooLongMs)) fails(connection) }, tooLongMs) : undefined
    const unanswered = setTimeout(() => ending.abort(new Error('The server didn’t answer')), NO_ANSWER_MS)
    try {
      const response = await send(new Request(request, {signal: ending.signal}))
      const isLate = now() - began >= AT_ONCE_MS
      // Here, because a large answer takes a while itself.
      clearTimeout(heldOpen)
      clearTimeout(unanswered)
      clearTimeout(tooLong)
      if (connection === ROOMS) await response.clone().arrayBuffer() // it can still break off
      isAnswered = true
      asked.accepted = asked.unheard = response.ok
      if (asked.accepted && waits && isLate) waitedForNews()
      if (connection === ROOMS && asked.accepted) unansweredSince = null
      if (connection === ROOMS && !asked.accepted) hear(false)
      return response
    } catch (error) {
      if (connection === ROOMS && !request.signal.aborted) hear(false)
      throw error
    } finally {
      clearTimeout(heldOpen)
      clearTimeout(unanswered)
      clearTimeout(tooLong)
      asked.ended = now()
      const tookMs = asked.ended - began
      if (connection === ROOMS && tookMs > ASLEEP_MS) unansweredSince = null
      // One that the engine gave up says nothing: it does so to ask for another room too, and when the
      // other connection failed. Nor does one that broke off while the device was asleep.
      if ((request.signal.aborted && !isAnswered) || (!asked.accepted && tookMs > ASLEEP_MS)) {
        const tries = isStep && waits ? 0 : asked.tries // it got through the whole list
        // If it had asked for something else since the last answer, it did get something out of that.
        const repeats = before?.reach === reach ? asked.repeats : 0
        if (before) last.set(connection, {...before, tries, repeats, accepted: isRepeated && before.accepted, ended: isRepeated ? asked.ended : before.ended, wasLeft: true})
        else last.delete(connection)
      } else if (!asked.accepted) asked.repeats = 0
    }
  }
}
