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

const ROOMS = 'room-list'
const KEYS = 'encryption'
type Mode = {kind: 'works' | 'drops' | 'silent' | 'useless' | 'unreadable' | 'forgets'} | {kind: 'slow' | 'refuses' | 'breaks off waiting'; after: number} | {kind: 'refuses more'; than: number; after: number}
const kindOf = <K extends string>(kind: K) => fc.constant(kind)
const takes = fc.oneof(fc.integer({min: 1, max: 900}), fc.integer({min: 1000, max: 55_000}))
const mode: fc.Arbitrary<Mode> = fc.oneof(
  {weight: 3, arbitrary: fc.record({kind: kindOf('works')})},
  {weight: 2, arbitrary: fc.record({kind: kindOf('slow'), after: takes})},
  {weight: 3, arbitrary: fc.record({kind: kindOf('refuses'), after: takes})},
  fc.record({kind: kindOf('drops')}),
  fc.record({kind: kindOf('silent')}), // the connection is dead, and nobody says so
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
  /** How long the engine takes to find out that the server is there. */
  checks: fc.array(fc.oneof(fc.constant(0), fc.integer({min: 1, max: 20_000})), {minLength: 1, maxLength: 5}),
  /** After how long somebody opens a room, for which the engine gives up what it asks for rooms and asks anew. */
  opens: fc.array(fc.integer({min: 100, max: 100_000}), {maxLength: 5}),
  /** After how long the clock changes, and by how much: it was set, or the device slept and nothing ran meanwhile. */
  clock: fc.array(fc.record({after: fc.integer({min: 100, max: 300_000}), by: fc.oneof(fc.constantFrom(-3_600_000, 3_600_000), fc.integer({min: -120_000, max: 300_000}))}), {maxLength: 3}),
})

/** By then a message must be here, or a person must be told. All times are while the device is awake. */
const TOLD_MS = 120_000
/** Nobody is told that sooner after an answer, and after one that was followed by a refusal. */
const AT_LEAST_MS = 35_000
const AT_LEAST_REFUSED_MS = 20_000
/** After so long in which the server works for rooms, messages arrive soon, and nothing says that they don't. */
const RECOVERED_MS = 120_000
const SOON_MS = 60_000

const OPENED = new Error('a room was opened')
const OTHER_FAILED = new Error('the other one failed')
const sleep = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms) })
const fine: Mode = {kind: 'works'}

fuzz('messages arrive when the server lets them, a person is told when they don’t, and not otherwise', 30, fc.asyncProperty(story, async ({phases, lastRoom, quiet, checks, opens, clock}) => {
  vi.useFakeTimers()
  const began = performance.now()
  const wrong = new Set<string>()
  const ends = phases.map((_, i) => began + phases.slice(0, i + 1).reduce((sum, {lasts}) => sum + lasts, 0))
  const over = ends.at(-1)!
  const phaseAt = (time: number) => phases.find((_, i) => time < ends[i]) ?? {rooms: fine, keys: fine}
  const modeOf = (name: string) => phaseAt(performance.now())[name === ROOMS ? 'rooms' : 'keys']
  /** Whether that worked for long enough. */
  const hasWorked = (...of: ('rooms' | 'keys')[]) => {
    const lastBad = phases.findLastIndex((phase, i) => (i === 0 || ends[i - 1] <= performance.now()) && of.some(name => phase[name].kind !== 'works'))
    return performance.now() - (lastBad < 0 ? began : ends[lastBad]) >= RECOVERED_MS
  }
  let check = 0
  const nextCheck = () => checks[check++ % checks.length]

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
  /** When there was a right answer about rooms last. */
  let answeredAt = began
  /** When one about rooms was refused last, so that nobody waits for news. */
  let refusedAt = -Infinity
  let heard: boolean | null = null
  /** Until then the engine itself said that it's offline. */
  let offlineUntil = -Infinity
  let toldStuckAt = -Infinity
  let nonsenseAt = -Infinity
  /** When each of the answers was that the engine couldn't read, in a row. */
  const unreadable: Record<string, number[]> = {[ROOMS]: [], [KEYS]: []}
  let asked: number[] = []
  const look = setInterval(() => {
    const waitsFor = performance.now() - Math.max(news[ROOMS].next, offlineUntil)
    // Opening a room ends what the server is asked for, and nobody can know that it wouldn't have answered.
    if (waitsFor > TOLD_MS + opens.length * 50_000 && told !== 'failing') wrong.add('a message doesn’t arrive, and nobody says so')
    if (!hasWorked('rooms')) return
    if (told === 'failing') wrong.add('the server works, and it says that messages don’t arrive')
    if (waitsFor > SOON_MS) wrong.add('the server works, and a message doesn’t arrive')
  }, 5000)

  type Said = 'news' | 'nothing' | 'unreadable'
  const serve = async (name: typeof ROOMS | typeof KEYS, reach: number, waits: boolean, position: string, signal: AbortSignal): Promise<Response> => {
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
      }
      return Response.json(said)
    }
    const now = modeOf(name)
    if (now.kind === 'silent') await wait(Infinity)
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
      nonsenseAt = performance.now()
      return say(now.kind === 'useless' ? 'nothing' : 'unreadable')
    }
    if (now.kind === 'forgets' && position) return new Response('{}', {status: 400})
    if (position && waits) await wait(Math.max(0, Math.min(news[name].next - performance.now(), 30_000)))
    if (name === ROOMS) answeredAt = performance.now()
    // The first answer always brings a position, and the newest messages.
    return say(!position || news[name].isThere() ? 'news' : 'nothing')
  }
  const fetch = brakeSyncs(async input => {
    if (typeof input === 'string') {
      if (modeOf(ROOMS).kind === 'drops' && modeOf(KEYS).kind === 'drops') throw new TypeError('Failed to fetch')
      return new Response('{}')
    }
    const {signal, url} = input as Request
    signal.throwIfAborted()
    const query = new URL(url).searchParams
    const [name, position, reach, timeout, since] = ['of', 'pos', 'reach', 'timeout', 'since'].map(key => query.get(key)!)
    if (hasWorked('rooms', 'keys') && performance.now() > Number(since)) wrong.add('all works, and a request is held up')
    asked = [...asked.filter(at => at > performance.now() - 60_000), performance.now()]
    // The first few go at once each time that one begins anew, and going down the list takes one for every 100 rooms. What runs
    // away asks thousands of times.
    if (asked.length > 100 + 15 * lastRoom / 100) wrong.add('the server is asked again and again for nothing')
    return serve(name as typeof ROOMS, Number(reach), timeout !== '0', position, signal)
  }, state => {
    if (state !== 'stuck') {
      if (state === 'failing' && told === 'fine' && lastRoom !== 19 && performance.now() < answeredAt + (refusedAt < answeredAt ? AT_LEAST_MS : AT_LEAST_REFUSED_MS)) wrong.add('there was an answer just now, and it says that messages don’t arrive')
      told = state
      return
    }
    toldStuckAt = performance.now()
    // With exactly 20 rooms the second request is the same as the first. If each time something ends it, that can look stuck.
    if (nonsenseAt < performance.now() - 200_000 && lastRoom !== 19) wrong.add('called stuck, but the server didn’t answer nonsense')
  }, answered => { heard = answered })

  let isOver = false
  const positions = {[ROOMS]: 0, [KEYS]: 0}
  const inFlight = new Map<string, AbortController>()
  type Outcome = 'answered' | 'failed' | 'expired' | 'opened' | 'stopped'
  const ask = async (name: typeof ROOMS | typeof KEYS, reach: number, waits: boolean): Promise<Outcome> => {
    const abort = new AbortController()
    inFlight.set(name, abort)
    const lists = name === ROOMS ? {all_rooms: {ranges: [[0, reach]]}} : {}
    const response = await fetch(`https://x/_matrix/client/unstable/org.matrix.simplified_msc3575/sync?pos=${positions[name] || ''}&timeout=${waits ? 30_000 : 0}&of=${name}&reach=${reach}&since=${performance.now()}`,
      {method: 'POST', body: JSON.stringify({conn_id: name, lists}), signal: abort.signal}).catch(() => null)
    const {reason} = abort.signal as {reason?: unknown}
    if (reason) return reason === OPENED ? 'opened' : 'stopped'
    if (name === ROOMS && !response?.ok && heard !== false) wrong.add('the server didn’t answer about rooms, and it says that it did')
    if (name === ROOMS && !response?.ok) refusedAt = performance.now()
    if (!response?.ok) unreadable[name] = []
    if (response?.status === 400) return 'expired'
    if (!response?.ok) return 'failed'
    const said = await response.json() as Said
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
  const engine = async () => {
    while (!isOver) {
      const round: {end: Outcome | null} = {end: null}
      await Promise.all([run(ROOMS, round), run(KEYS, round)])
      if (round.end === 'expired') positions[ROOMS] = positions[KEYS] = 0
      else {
        await sleep(nextCheck())
        while (!isOver && !await fetch('https://x/_matrix/client/versions').then(({ok}) => ok, () => false)) {
          offlineUntil = Infinity
          await sleep(1000)
        }
        if (offlineUntil === Infinity) offlineUntil = performance.now()
      }
    }
  }
  const visitor = async () => {
    for (const after of opens) {
      await sleep(after)
      inFlight.get(ROOMS)?.abort(OPENED)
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
    const all = Promise.all([engine(), visitor(), moveClock()])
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
