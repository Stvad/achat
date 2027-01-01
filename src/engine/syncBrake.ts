import {watchArrival} from './arrival'

/** `stuck`: the server answers, and the engine still doesn't get on, so what it has in memory or
 *  stored is in the way. Said again and again, but not while something is being sent. `failing`: messages don't
 *  arrive, whatever the reason. Said again and again, too. `fine`: they do again. */
export type SyncState = 'stuck' | 'failing' | 'fine'

/** What the server keeps open for longer waits for news. */
const AT_ONCE_MS = 5000
/** No server takes that long to say that there's no news, nor for the next part of a large answer. */
const NO_ANSWER_MS = 60_000
/** How long the engine has the server wait for news, when it has nothing else to ask. */
const USUAL_WAIT_MS = 30_000
/** The engine gives its short sync for keys 7 seconds for all of an answer, but not in a browser. What's dropped comes again with the usual one. */
const SHORT_NO_ANSWER_MS = 10_000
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
  /** The same since the server refused last, and only those whose answer the engine failed over. */
  repeats: number
  /** Null as long as there's no answer. By `performance.now()`, which setting the clock doesn't change. */
  ended: number | null
  accepted: boolean
  /** Something asked after this one was given up by the engine. */
  wasLeft: boolean
  /** The engine has failed since, so it begins again. */
  hasFailed: boolean
  /** Whether there was an answer that `hear` hasn't been told of. */
  unheard: boolean
}

/** A message or a file on its way out. */
const isSending = (pathname: string) => /\/(send\/|media\/.*upload)/.test(pathname)

export const urlOf = (input: RequestInfo | URL) => new URL(input instanceof Request ? input.url : input)

const withoutWaiting = async (request: Request): Promise<Request> => {
  const url = urlOf(request)
  url.searchParams.set('timeout', '0')
  const {method, headers, credentials, signal} = request
  return new Request(url, {method, headers, credentials, signal, body: await request.text()})
}

const shortOf = (name: string) => `${name}, short`
/** What the engine calls the one for rooms, which brings their messages. */
const ROOMS = 'room-list'
/** Whom a sync is for (the engine has one for rooms, and one for keys), and the last room that it wants to know about. */
const read = async (request: Request): Promise<{name: string; lastRoom: number}> => {
  const body = await request.clone().json().catch(() => null) as {conn_id?: unknown; lists?: Record<string, {ranges?: ([number, number] | null)[] | null} | null> | null} | null
  const ends = Object.values(body?.lists ?? {}).flatMap(list => list?.ranges ?? []).map(range => range?.[1])
  return {name: String(body?.conn_id), lastRoom: Math.max(0, ...ends.filter(end => typeof end === 'number'))}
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
  /** The `Request`s that are out, each with those it was made from. WebKit loses an abort once any of them was collected as
   *  garbage, and neither `fetch` nor their signals keep them. */
  const held = new Set<readonly unknown[]>()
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
  const waitNoLonger = () => waiting.forEach(end => end())
  // The first try can still fail, because the device says so before everything on the way works.
  addEventListener('online', () => {
    last.forEach(asked => { asked.tries = Math.min(asked.tries, FREE_TRIES) })
    waitNoLonger()
  })
  /** Syncing works. If it failed for a while before, the other connection needn't wait any longer. */
  const getsOn = ({tries}: Asked) => { if (tries > FREE_TRIES) waitNoLonger() }
  const refused = () => {
    rooms.refused()
    hear(false)
  }

  return async (input, init) => {
    const {pathname, searchParams} = urlOf(input)
    if (isSending(pathname)) {
      sending++
      return send(input, init).finally(() => { sending-- })
    }
    if (pathname.endsWith('/versions')) last.forEach(asked => { asked.hasFailed = true }) // it asks this each time that a sync failed
    if (!pathname.endsWith('/sync')) return send(input, init)
    let request = new Request(input, init)
    const position = searchParams.get('pos') ?? ''
    const waitMs = Number(searchParams.get('timeout'))
    const {name, lastRoom} = await read(request)
    const isForRooms = name === ROOMS
    /** While neither of the usual two runs, as after a failure, the engine has a short one of the same name, if there's a message whose key it hasn't got. */
    const isShort = !isForRooms && waitMs > 0 && waitMs < USUAL_WAIT_MS
    const connection = isShort ? shortOf(name) : name // counts for itself
    // It begins anew for each message. After one that was answered, that's no repetition.
    if (isShort && !position && last.get(connection)?.accepted) last.delete(connection)
    const before = last.get(connection)
    /** The engine has all there is, and wants to wait for news. */
    const hasAll = waitMs > 0
    // Whoever goes from room to room has the engine give up each request before there's an answer. This one brings it at once.
    const mustAnswer = hasAll && isForRooms && !!before?.wasLeft
    if (mustAnswer) request = await withoutWaiting(request)
    /** The server may take its time. */
    const waits = hasAll && !mustAnswer
    const reach = waits ? Infinity : lastRoom // it does that once it has all rooms
    const since = before?.ended == null ? Infinity : performance.now() - before.ended
    // The first answer always brings a position, so getting one proves nothing.
    const isRepeated = !!before && (before.position === position || !before.position || !position)
    /** It asks for something else than what was answered: more of the list, or from the position that brought. */
    const isFurther = !!before?.accepted && (before.position !== position || (reach !== before.reach && reach !== FIRST_REACH))
    /** With exactly 20 rooms the second step is the same as the first, which it otherwise is only after a failure. */
    const isTwice = !!before?.accepted && !before.hasFailed && !waits && reach === before.reach
    const isStep = isRepeated && isFurther
    /** After what was given up it has to ask again. */
    const isInVain = isRepeated && !isStep && !before.wasLeft
    /** Otherwise the server stays at this position by itself, as Synapse does while it writes somebody else's keys. Then waiting
     *  helps, and a fresh engine wouldn't. */
    const hasFailedOver = isInVain && before.hasFailed
    const asked: Asked = {
      position, reach, tries: isRepeated ? before.tries + Number(isInVain) : 0, repeats: isRepeated ? before.repeats + Number(hasFailedOver) : 0,
      ended: null, accepted: false, wasLeft: false, hasFailed: false, unheard: false,
    }
    last.set(connection, asked)
    if (hasFailedOver && asked.repeats >= STUCK_AFTER && !sending) report('stuck')
    if (before?.position && before.accepted && before.position !== position) getsOn(before)
    if (isForRooms) {
      rooms.asked()
      if (isFurther || isTwice) rooms.arrived() // so the last answer was of use
      if (before?.unheard && hasAll) {
        before.unheard = false // asking again after losing the network says nothing
        hear(true)
      }
      isLoading = !hasAll
      if (hasAll) waitingForRooms.forEach(end => end())
    }
    if (asked.tries > FREE_TRIES && !isStep) await wait(Math.min(FIRST_WAIT_MS * 2 ** (asked.tries - FREE_TRIES - 1), LONGEST_WAIT_MS) - since, request.signal, waiting)
    // If it goes on failing, the engine gives up the one for rooms too, and each time before there's an answer. But without
    // keys new messages can't be read, so a single failure doesn't make it wait. The short one never does: the engine
    // asks for no rooms until it's through.
    if (!isForRooms && !isShort && asked.tries > 1 && isLoading) await wait(NO_ANSWER_MS, request.signal, waitingForRooms)

    const began = performance.now()
    let tookMs = 0
    // The engine would wait for ever, as long as the other connection gets answers.
    const ending = new AbortController()
    request.signal.addEventListener('abort', () => ending.abort(request.signal.reason))
    if (request.signal.aborted) ending.abort(request.signal.reason)
    let unanswered: ReturnType<typeof setTimeout> | undefined
    const endIn = (ms: number) => {
      clearTimeout(unanswered)
      unanswered = setTimeout(() => ending.abort(new Error('The server didn’t answer')), ms)
    }
    endIn(isShort ? SHORT_NO_ANSWER_MS : NO_ANSWER_MS)
    const sent = new Request(request, {signal: ending.signal})
    const all = [input, request, sent]
    held.add(all)
    try {
      const response = await send(sent)
      tookMs = performance.now() - began // here, because a large answer takes a while itself
      const parts = response.clone().body?.getReader() // it can still break off, or stall
      while (parts && !(await parts.read()).done) if (!isShort) endIn(NO_ANSWER_MS)
      asked.accepted = asked.unheard = response.ok
      if (isForRooms && !response.ok) refused()
      return response
    } catch (error) {
      if (isForRooms && !request.signal.aborted) refused()
      throw error
    } finally {
      held.delete(all)
      clearTimeout(unanswered)
      tookMs ||= performance.now() - began
      asked.ended = performance.now()
      const isLeft = request.signal.aborted
      // The one for rooms asks to wait only after an answer for all of them. The one for keys always does, so if it's
      // open for a while, it can as well be about to fail.
      const hasWaited = waits && tookMs >= AT_ONCE_MS && (isForRooms || asked.accepted)
      if (hasWaited || (isLeft && isStep && waits)) asked.tries = asked.repeats = 0
      if (hasWaited) last.delete(shortOf(name)) // how that failed once says nothing any more
      if (isForRooms && hasWaited && asked.accepted) rooms.arrived()
      if (isLeft) {
        // It says nothing: the engine does so to ask for another room too, and when the other connection failed.
        if (before) last.set(connection, {...before, tries: asked.tries, repeats: asked.repeats, accepted: false, wasLeft: true})
        else last.delete(connection)
      } else if (!asked.accepted) asked.repeats = 0
    }
  }
}
