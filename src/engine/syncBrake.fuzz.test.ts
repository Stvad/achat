import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {brakeSyncs, type SyncState} from './syncBrake'

// An engine with its two syncs, and a server that has good and bad times for each. What's checked is what a person
// would: whether the messages that the server has get here, and whether what's said about that is true. All that goes by
// `performance.now()`, which the clock of the device doesn't change.
//
// The engine does as its source says (sync_service.rs, room_list_service/state.rs, sliding_sync/mod.rs). When one sync
// fails, it gives up the other, asks whether the server is there, and begins both again. The one for rooms then asks for
// the first 20, then for the first 100 or as many as there are, and goes down the list, each time without having the
// server wait. Only after that it asks to wait for news. When the server has forgotten a position, both begin anew at once.
//
// For a message that it can't read, it asks for keys itself if neither sync is running (notification_client.rs). There's one permit for keys: the usual sync for them
// begins only once that's through, and until then the engine doesn't see that the one for rooms failed.

const ROOMS = 'room-list'
const KEYS = 'encryption'
type Mode = {kind: 'works' | 'drops' | 'silent' | 'stalls' | 'useless' | 'unreadable' | 'forgets'} | {kind: 'slow' | 'refuses' | 'breaks off waiting'; after: number} | {kind: 'refuses more'; than: number; after: number}
const kindOf = <K extends string>(kind: K) => fc.constant(kind)
const takes = fc.oneof(fc.integer({min: 1, max: 900}), fc.integer({min: 1000, max: 55_000}))
const mode: fc.Arbitrary<Mode> = fc.oneof(
  {weight: 3, arbitrary: fc.record({kind: kindOf('works')})},
  {weight: 2, arbitrary: fc.record({kind: kindOf('slow'), after: takes})},
  {weight: 3, arbitrary: fc.record({kind: kindOf('refuses'), after: takes})},
  fc.record({kind: kindOf('drops')}),
  fc.record({kind: kindOf('silent')}), // the connection is dead, and nobody says so
  fc.record({kind: kindOf('stalls')}), // the same, halfway through each answer
  fc.record({kind: kindOf('useless')}), // asked to wait for news, it says at once that there is none
  fc.record({kind: kindOf('unreadable')}), // for the engine that's a failure
  fc.record({kind: kindOf('forgets')}), // each position it gives
  fc.record({kind: kindOf('breaks off waiting'), after: fc.integer({min: 6000, max: 25_000})}), // as some proxies do
  fc.record({kind: kindOf('refuses more'), than: fc.constantFrom(19, 99, 199), after: takes}),
)
const phase = fc.record({rooms: mode, keys: mode, lasts: fc.oneof(fc.integer({min: 1000, max: 60_000}), fc.integer({min: 200_000, max: 400_000}))})
/** The server is gone altogether. */
const outage = phase.map(({lasts}): typeof phase extends fc.Arbitrary<infer T> ? T : never => ({rooms: {kind: 'drops'}, keys: {kind: 'drops'}, lasts}))
const story = fc.record({
  phases: fc.array(fc.oneof({weight: 5, arbitrary: phase}, outage), {minLength: 1, maxLength: 4}),
  lastRoom: fc.constantFrom(0, 9, 19, 60, 299, 999),
  /** How long it is until the next message, one after the other. */
  quiet: fc.array(fc.oneof(fc.integer({min: 500, max: 5000}), fc.integer({min: 10_000, max: 300_000})), {minLength: 1, maxLength: 12}),
  /** After a failure, how long the engine takes to ask whether the server is there, and how often in a row it hears that it isn't. */
  checks: fc.array(fc.record({takes: fc.oneof(fc.constant(0), fc.integer({min: 1, max: 20_000})), fails: fc.oneof({weight: 3, arbitrary: fc.constant(0)}, fc.integer({min: 1, max: 4}))}), {minLength: 1, maxLength: 5}),
  /** After how long somebody opens a room, for which the engine gives up what it asks for rooms and asks anew. */
  opens: fc.array(fc.oneof(fc.integer({min: 100, max: 100_000}), fc.integer({min: 5000, max: 28_000})), {maxLength: 12}),
  /** After how long the device says that it has a connection again, whether that helps or not. */
  connects: fc.array(fc.oneof(fc.integer({min: 5, max: 3000}), fc.integer({min: 100, max: 100_000})), {maxLength: 12}),
  /** After how long a message comes that can't be read yet. */
  unread: fc.array(fc.oneof(fc.integer({min: 1, max: 500}), fc.integer({min: 100, max: 100_000})), {maxLength: 12}),
  /** Somebody goes from room to room, beginning when one of the times is over, such as an outage. */
  walks: fc.option(fc.record({after: fc.nat(3), every: fc.integer({min: 2000, max: 20_000}), times: fc.integer({min: 5, max: 60})})),
  /** After how long the clock changes, and by how much: it was set, or the device slept and nothing ran meanwhile. */
  clock: fc.array(fc.record({after: fc.integer({min: 100, max: 300_000}), by: fc.oneof(fc.constantFrom(-3_600_000, 3_600_000), fc.integer({min: -120_000, max: 300_000}))}), {maxLength: 3}),
})

/** When the server has had a message for so long, it must be here, or a person must be told. Only the time counts in which
 *  the device was awake, and nothing excuses it. */
const TOLD_MS = 75_000
/** The server takes no longer than that for each answer, there and back, or messages don't come through as they are sent. */
const SLOW_MS = 17_000
/** How long the two syncs wait for news, and the one for a message that can't be read. */
const USUAL_MS = 30_000
const SHORT_MS = 3000
/** How long that one goes on at least. */
const LOOKS_MS = 6000
/** The longest that one which goes on failing is held back. */
const HELD_MS = 15_000
/** And how long it gets for its answer. */
const ENDED_MS = 10_000
/** What's said for less time isn't shown (`src/app/connection.ts`). */
const SHOWN_MS = 5000
/** Somebody is told only if a message wouldn't have come through for so long at a stretch, since the last right answer. It's said a
 *  minute after that at the earliest (`arrival.ts`), and the server may have held the next request for 30 seconds of it. */
const CLOSED_MS = 60_000 + SHOWN_MS - SLOW_MS - 30_000
/** After so long in which the server works for rooms, messages arrive soon, and nothing says that they don't. */
const RECOVERED_MS = 120_000
const SOON_MS = 60_000
/** When the server is back, what it has had since then must be here after so long. */
const BACK_MS = 100_000

const OPENED = new Error('a room was opened')
const OTHER_FAILED = new Error('the other one failed')
const sleep = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms) })
const fine: Mode = {kind: 'works'}

fuzz('messages arrive when the server lets them, a person is told when they don’t, and not otherwise', 30, fc.asyncProperty(story, async ({phases, lastRoom, quiet, checks, opens, connects, unread, walks, clock}) => {
  vi.useFakeTimers()
  const began = performance.now()
  const wrong = new Set<string>()
  const ends = phases.map((_, i) => began + phases.slice(0, i + 1).reduce((sum, {lasts}) => sum + lasts, 0))
  const over = ends.at(-1)!
  const phaseAt = (time: number) => phases.find((_, i) => time < ends[i]) ?? {rooms: fine, keys: fine}
  const modeOf = (name: string) => phaseAt(performance.now())[name === ROOMS ? 'rooms' : 'keys']
  /** For how long that has worked. */
  const worksFor = (...of: ('rooms' | 'keys')[]) => {
    const lastBad = phases.findLastIndex((phase, i) => (i === 0 || ends[i - 1] <= performance.now()) && of.some(name => phase[name].kind !== 'works'))
    return performance.now() - (lastBad < 0 ? began : ends[lastBad])
  }
  const hasWorked = (...of: ('rooms' | 'keys')[]) => worksFor(...of) >= RECOVERED_MS
  let check = 0
  let fails = 0

  /** What's new for a sync, and when. */
  const createNews = () => {
    let i = 0
    let next = began + quiet[0]
    return {
      get next() { return next },
      isThere: () => next <= performance.now(),
      /** All that's there by now. */
      deliver: () => { while (next <= performance.now()) next += quiet[++i % quiet.length] },
    }
  }
  const news = {[ROOMS]: createNews(), [KEYS]: createNews()}

  let told: SyncState = 'fine'
  let showing: ReturnType<typeof setTimeout> | undefined
  /** Since when a message about rooms wouldn't have come through, if one had come. Null while it would. */
  let closedAt: number | null = began
  /** The longest that was at a stretch, before now, since the last right answer. */
  let wasClosedFor = 0
  const closedFor = () => Math.max(wasClosedFor, closedAt === null ? 0 : performance.now() - closedAt)
  let heard: boolean | null = null
  let toldStuckAt = -Infinity
  /** Which sync got a last answer that the engine can't read. A fresh one helps only against that. */
  const nonsense = {[ROOMS]: false, [KEYS]: false}
  /** When each of the answers was that the engine couldn't read, in a row. */
  const unreadable: Record<string, number[]> = {[ROOMS]: [], [KEYS]: []}
  let asked: number[] = []
  /** How often somebody went to another room since something new came last. */
  let opened = 0
  /** When the device said that it has a connection again. */
  let connected: number[] = []
  const look = setInterval(() => {
    const waitsFor = performance.now() - news[ROOMS].next
    if (waitsFor > TOLD_MS && told !== 'failing') wrong.add('a message doesn’t arrive, and nobody says so')
    if (worksFor('rooms') > BACK_MS && waitsFor > BACK_MS) wrong.add('the server is back, and messages don’t come')
    if (!hasWorked('rooms')) return
    if (told === 'failing') wrong.add('the server works, and it says that messages don’t arrive')
    if (waitsFor > SOON_MS) wrong.add('the server works, and a message doesn’t arrive')
  }, 5000)

  type Said = 'news' | 'nothing' | 'unreadable'
  const serve = async (name: typeof ROOMS | typeof KEYS, reach: number, waitMs: number, position: string, signal: AbortSignal): Promise<Response> => {
    const waits = waitMs > 0
    const isShort = waits && waitMs < USUAL_MS
    const wait = (ms: number) => new Promise<void>((resolve, reject) => {
      const timer = ms === Infinity ? undefined : setTimeout(resolve, ms)
      signal.addEventListener('abort', () => {
        clearTimeout(timer)
        reject(signal.reason as Error)
      })
    })
    const say = (said: Said) => {
      if (said === 'news') {
        news[name].deliver()
        asked = []
        opened = 0
      }
      return Response.json(said)
    }
    const now = modeOf(name)
    if (now.kind === 'silent') await wait(Infinity)
    if (now.kind === 'stalls') {
      await wait(20)
      return new Response(new ReadableStream({start: body => {
        body.enqueue(new TextEncoder().encode('"ne'))
        signal.addEventListener('abort', () => body.error(signal.reason))
      }}))
    }
    if (now.kind === 'drops') {
      await wait(5)
      throw new TypeError('Failed to fetch')
    }
    if (now.kind === 'refuses' || (now.kind === 'refuses more' && reach > now.than) || (now.kind === 'breaks off waiting' && waits)) {
      await wait(now.after)
      return new Response('{}', {status: 504})
    }
    await wait(now.kind === 'slow' ? now.after : 20)
    if (now.kind === 'unreadable' || (now.kind === 'useless' && waits)) {
      if (!isShort) nonsense[name] = now.kind === 'unreadable'
      return say(now.kind === 'useless' ? 'nothing' : 'unreadable')
    }
    if (now.kind === 'forgets' && position) return new Response('{}', {status: 400})
    const isOpen = name === ROOMS && (now.kind !== 'slow' || now.after <= SLOW_MS)
    if (isOpen) [wasClosedFor, closedAt] = [closedFor(), null]
    try {
      if (position && waits) await wait(Math.max(0, Math.min(news[name].next - performance.now(), waitMs)))
      if (name === ROOMS) [wasClosedFor, closedAt] = [0, performance.now()]
    } finally {
      if (isOpen) closedAt = performance.now()
    }
    if (!isShort) nonsense[name] = false
    // The first answer always brings a position, and the newest messages.
    return say(!position || news[name].isThere() ? 'news' : 'nothing')
  }
  const fetch = brakeSyncs(async input => {
    if (typeof input === 'string') {
      if (modeOf(ROOMS).kind === 'drops' && modeOf(KEYS).kind === 'drops') throw new TypeError('Failed to fetch')
      return new Response('{}', {status: fails-- > 0 ? 502 : 200})
    }
    const {signal, url} = input as Request
    signal.throwIfAborted()
    const query = new URL(url).searchParams
    const [name, position, reach, timeout, since] = ['of', 'pos', 'reach', 'timeout', 'since'].map(key => query.get(key)!)
    if (hasWorked('rooms', 'keys') && performance.now() > Number(since)) wrong.add('all works, and a request is held up')
    if (Number(timeout) === SHORT_MS && performance.now() - Number(since) > HELD_MS) wrong.add('looking for a key is held up, and no rooms are asked for meanwhile')
    const isRecent = (at: number) => at > performance.now() - 60_000
    asked = [...asked.filter(isRecent), performance.now()]
    connected = connected.filter(isRecent)
    // The first few go at once each time that one begins anew, and going down the list takes one for every 100 rooms. What runs
    // away asks thousands of times. Somebody who goes to another room makes it two more. With a new connection both syncs get their
    // quick tries again: about eight, each of which goes down the list.
    if (asked.length > 100 + 15 * lastRoom / 100 + 2 * opened + (16 + 8 * lastRoom / 100) * connected.length) wrong.add('the server is asked again and again for nothing')
    return serve(name as typeof ROOMS, Number(reach), Number(timeout), position, signal)
  }, state => {
    if (state !== 'stuck') {
      if (state === 'failing' && told === 'fine') showing = setTimeout(() => { if (closedFor() < CLOSED_MS) wrong.add('messages come through, and it says that they don’t') }, SHOWN_MS)
      if (state === 'fine') clearTimeout(showing)
      told = state
      return
    }
    toldStuckAt = performance.now()
    if (!nonsense[ROOMS] && !nonsense[KEYS]) wrong.add('called stuck, but the server didn’t answer nonsense')
  }, answered => { heard = answered })

  let isOver = false
  const positions = {[ROOMS]: 0, [KEYS]: 0}
  const inFlight = new Map<string, AbortController>()
  type Outcome = 'answered' | 'failed' | 'expired' | 'opened' | 'stopped'
  const send = (name: typeof ROOMS | typeof KEYS, position: number, reach: number, waitMs: number, signal?: AbortSignal) => {
    const lists = name === ROOMS ? {all_rooms: {ranges: [[0, reach]]}} : {}
    return fetch(`https://x/_matrix/client/unstable/org.matrix.simplified_msc3575/sync?pos=${position || ''}&timeout=${waitMs}&of=${name}&reach=${reach}&since=${performance.now()}`,
      {method: 'POST', body: JSON.stringify({conn_id: name, lists}), signal}).catch(() => null)
  }
  const ask = async (name: typeof ROOMS | typeof KEYS, reach: number, waits: boolean): Promise<Outcome> => {
    const abort = new AbortController()
    inFlight.set(name, abort)
    const response = await send(name, positions[name], reach, waits ? USUAL_MS : 0, abort.signal)
    const {reason} = abort.signal as {reason?: unknown}
    if (reason) return reason === OPENED ? 'opened' : 'stopped'
    if (name === ROOMS && !response?.ok && heard !== false) wrong.add('the server didn’t answer about rooms, and it says that it did')
    if (!response?.ok) unreadable[name] = []
    if (response?.status === 400) return 'expired'
    if (!response?.ok) return 'failed'
    const said = await response.json().catch(() => null) as Said | null
    if (said === null) return 'failed'
    unreadable[name] = said === 'unreadable' ? [...unreadable[name], performance.now()] : []
    if (unreadable[name].length >= 10 && toldStuckAt < unreadable[name][0]) wrong.add('the engine is stuck, and nobody says so')
    if (said === 'news') positions[name]++
    return said === 'unreadable' ? 'failed' : 'answered'
  }
  /** Until one isn't answered, of either sync. */
  const run = async (name: typeof ROOMS | typeof KEYS, round: {end: Outcome | null}) => {
    let [reach, waits, isGrowing] = name === ROOMS ? [19, false, false] : [0, true, true]
    for (;;) {
      const outcome = await ask(name, reach, waits)
      if (outcome === 'failed' || outcome === 'expired') {
        round.end ??= outcome
        inFlight.get(name === ROOMS ? KEYS : ROOMS)?.abort(OTHER_FAILED)
      }
      if (round.end || isOver) return
      if (outcome === 'opened') continue
      if (isGrowing && reach >= lastRoom) waits = true
      else if (!waits) reach = Math.min(isGrowing ? reach + 100 : 99, lastRoom)
      isGrowing = true
    }
  }
  /** Until whoever asks for keys is through. */
  let keysAreFree = Promise.resolve()
  let isSyncing = false
  const lookForKey = async () => {
    const until = performance.now() + LOOKS_MS
    for (let position = 0; !isOver && performance.now() < until;) {
      const began = performance.now()
      const answer = await send(KEYS, position, 0, SHORT_MS)
      if (performance.now() - began > HELD_MS + ENDED_MS) wrong.add('looking for a key takes very long, and no rooms are asked for meanwhile')
      const said = answer?.ok ? await answer.json().catch(() => null) as Said | null : null
      if (said === null || said === 'unreadable') return
      if (said === 'news' || !position) position++ // the first answer always brings one
    }
  }
  const unreadOnes = async () => {
    for (const after of unread) {
      await sleep(after)
      if (!isSyncing) await (keysAreFree = lookForKey())
    }
  }
  const engine = async () => {
    while (!isOver) {
      const round: {end: Outcome | null} = {end: null}
      isSyncing = true
      await Promise.all([run(ROOMS, round), keysAreFree.then(() => { if (!round.end) return run(KEYS, round) })])
      isSyncing = false
      if (round.end === 'expired') positions[ROOMS] = positions[KEYS] = 0
      else {
        const next = checks[check++ % checks.length]
        fails = next.fails
        await sleep(next.takes)
        while (!isOver && !await fetch('https://x/_matrix/client/versions').then(({ok}) => ok, () => false)) await sleep(1000)
      }
    }
  }
  const open = () => {
    opened++
    inFlight.get(ROOMS)?.abort(OPENED)
  }
  const visitor = async () => {
    for (const after of opens) {
      await sleep(after)
      open()
    }
    if (!walks) return
    await sleep(Math.max(0, (ends[walks.after] ?? over) - performance.now()))
    for (let i = 0; i < walks.times; i++) {
      await sleep(walks.every)
      open()
    }
  }
  const connect = async () => {
    for (const after of connects) {
      await sleep(after)
      connected.push(performance.now())
      dispatchEvent(new Event('online'))
    }
  }
  const moveClock = async () => {
    for (const {after, by} of clock) {
      await sleep(after)
      vi.setSystemTime(Date.now() + by)
      if (by > 0) unreadable[ROOMS] = unreadable[KEYS] = [] // after a sleep it counts anew
    }
  }
  try {
    const all = Promise.all([engine(), visitor(), connect(), unreadOnes(), moveClock()])
    await vi.advanceTimersByTimeAsync(over - began + RECOVERED_MS + SOON_MS)
    expect([...wrong].join('; ')).toBe('')
    expect([told, heard], 'after a while in which all works').toEqual(['fine', true])
    isOver = true
    inFlight.forEach(abort => abort.abort(OTHER_FAILED))
    await vi.advanceTimersByTimeAsync(2_000_000)
    await all
  } finally {
    clearInterval(look)
    vi.useRealTimers()
  }
}))
