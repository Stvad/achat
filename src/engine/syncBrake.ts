import {watchArrival} from './arrival'

/** `stuck`: the server answers, and the engine still doesn't get on, so what it has in memory or
 *  stored is in the way. Said again and again, but not while something is being sent. `failing`: messages don't
 *  arrive, whatever the reason. Said again and again, too. `fine`: they do again. */
export type SyncState = 'stuck' | 'failing' | 'fine'

/** An engine that got on asks from a new position, or for more rooms: at a start it goes down the list in steps,
 *  and while nothing is new the position stays the same. One that didn't asks for the same again. That can take a
 *  while, because first it may ask whether the server is there at all. */
const ASKS_AGAIN_MS = 30_000
/** What the server keeps open for longer waits for news. */
const AT_ONCE_MS = 5000
/** No server takes that long to say that there's no news. */
const NO_ANSWER_MS = 60_000
/** With the first 20 rooms the engine begins, and begins again after each failure. Then it asks for the first 100, or as
 *  many as there are, which can be fewer. */
const FIRST_REACH = 19
/** Now and then one fails. */
const FREE_TRIES = 2
const FIRST_WAIT_MS = 250
const LONGEST_WAIT_MS = 15_000
const STUCK_AFTER = 4

interface Asked {
  /** Empty when it began anew. */
  position: string
  /** How far down the list of rooms. Waiting for news is the last step. */
  reach: number
  /** How many before it, in a row, didn't get the engine any further. */
  tries: number
  /** How many of those the server answered, since it refused last. */
  repeats: number
  /** Null as long as there's no answer. */
  ended: number | null
  accepted: boolean
  /** Something asked after this one was given up by the engine. */
  wasLeft: boolean
  /** Whether there was an answer that `hear` hasn't been told of. */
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
 * longer each time, says when it's stuck, and ends what gets no answer.
 *
 * Whether messages arrive is told apart from that, by `watchArrival`. How often something failed doesn't say it:
 * a slow server fails seldom, and one that refuses only to sync keys has the engine give up the sync for rooms.
 *
 * `hear` is told whether the server answers about rooms. True only once the engine asks again, because by then
 * it has worked through the answer, and is ready to wait for news: the first answers have only the newest
 * message of the newest rooms, and it asks for the rest at once.
 */
export const brakeSyncs = (send: typeof fetch, report: (state: SyncState) => void, hear: (answered: boolean) => void = () => {}): typeof fetch => {
  const rooms = watchArrival(arrives => report(arrives ? 'fine' : 'failing'))
  const last = new Map<string, Asked>()
  let sending = 0
  /** Rooms are asked for, and not all of them are there yet. */
  let isLoading = false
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
  /** Syncing works. If it failed for a while before, the other connection needn't wait any longer. */
  const getsOn = ({tries}: Asked) => { if (tries > FREE_TRIES) waiting.forEach(end => end()) }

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
    const isForRooms = connection === ROOMS
    const reach = waits ? Infinity : lastRoom // it does that once it has all rooms
    const before = last.get(connection)
    const since = before?.ended == null ? Infinity : Math.max(0, Date.now() - before.ended) // a clock can go back
    // The first answer always brings a position, so getting one proves nothing.
    const isRepeated = !!before && (before.position === position || !before.position || !position) && since < ASKS_AGAIN_MS
    /** It asks for something else than what was answered: more of the list, or from the position that brought. */
    const isFurther = !!before?.accepted && (before.position !== position || (reach !== before.reach && reach !== FIRST_REACH))
    const isStep = isRepeated && isFurther
    /** After what was given up it has to ask again. */
    const isInVain = isRepeated && !isStep && !before.wasLeft
    const asked: Asked = {
      position, reach, tries: isRepeated ? before.tries + Number(isInVain) : 0, repeats: isRepeated ? before.repeats + Number(isInVain && before.accepted) : 0,
      ended: null, accepted: false, wasLeft: false, unheard: false,
    }
    last.set(connection, asked)
    if (isInVain && asked.repeats >= STUCK_AFTER && !sending) report('stuck')
    if (before?.position && before.accepted && before.position !== position) getsOn(before)
    if (isForRooms) {
      rooms.asked()
      if (isFurther && !before.wasLeft) rooms.arrived() // so the last answer was of use
      if (before?.unheard && waits) {
        before.unheard = false // asking again after losing the network says nothing
        hear(true)
      }
      isLoading = !waits
      if (waits) waitingForRooms.forEach(end => end())
    }
    if (asked.tries > FREE_TRIES && !isStep) await wait(Math.min(FIRST_WAIT_MS * 2 ** (asked.tries - FREE_TRIES - 1), LONGEST_WAIT_MS) - since, request.signal, waiting)
    // If it fails again, the engine gives up the one for rooms too, and each time before there's an answer.
    if (!isForRooms && asked.tries > 0 && isLoading) await wait(NO_ANSWER_MS, request.signal, waitingForRooms)

    const began = performance.now() // which the clock doesn't change
    let tookMs = 0
    let isAnswered = false
    // The engine would wait for ever, as long as the other connection gets answers.
    const ending = new AbortController()
    request.signal.addEventListener('abort', () => ending.abort(request.signal.reason))
    if (request.signal.aborted) ending.abort(request.signal.reason)
    const unanswered = setTimeout(() => ending.abort(new Error('The server didn’t answer')), NO_ANSWER_MS)
    try {
      const response = await send(new Request(request, {signal: ending.signal}))
      tookMs = performance.now() - began // here, because a large answer takes a while itself
      clearTimeout(unanswered)
      if (isForRooms) await response.clone().arrayBuffer() // it can still break off
      isAnswered = true
      asked.accepted = asked.unheard = response.ok
      if (isForRooms && !response.ok) hear(false)
      return response
    } catch (error) {
      if (isForRooms && !request.signal.aborted) hear(false)
      throw error
    } finally {
      clearTimeout(unanswered)
      tookMs ||= performance.now() - began
      asked.ended = Date.now()
      const isLeft = request.signal.aborted && !isAnswered
      // The one for rooms asks to wait only after an answer for all of them. The one for keys always does, so if it's
      // open for a while, it can as well be about to fail.
      const hasWaited = waits && tookMs >= AT_ONCE_MS && (isForRooms || asked.accepted)
      if (hasWaited) getsOn(asked)
      if (hasWaited || (isLeft && isStep && waits)) asked.tries = asked.repeats = 0
      if (isForRooms && hasWaited && asked.accepted) rooms.arrived()
      if (isForRooms && waits && isLeft) rooms.beginAnew()
      if (isLeft) {
        // It says nothing: the engine does so to ask for another room too, and when the other connection failed. If it had
        // asked for something else since the last answer, it did get something out of that.
        const repeats = before?.reach === reach ? asked.repeats : 0
        if (before) last.set(connection, {...before, tries: asked.tries, repeats, accepted: isRepeated && before.accepted, ended: isRepeated ? asked.ended : before.ended, wasLeft: true})
        else last.delete(connection)
      } else if (!asked.accepted) asked.repeats = 0
    }
  }
}
