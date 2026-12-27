import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {brakeSyncs, type SyncState} from './syncBrake'

// An engine with its two syncs, and a server that has good and bad times for each. As in the engine's source
// (sync_service.rs, room_list_service/state.rs): when one sync fails, it gives up the other, asks
// whether the server is there, and begins both again. The one for rooms then asks for the first 20, then for
// the first 100 or as many as there are, and goes down the list, each time without having the server wait. Only after that it asks to wait for news.

const ROOMS = 'room-list'
type Mode = {kind: 'works' | 'drops' | 'silent' | 'useless' | 'unreadable'} | {kind: 'refuses'; after: number} | {kind: 'breaks off waiting'; after: number} | {kind: 'refuses more'; than: number; after: number}
const kindOf = <K extends string>(kind: K) => fc.constant(kind)
const takes = fc.oneof(fc.integer({min: 1, max: 900}), fc.integer({min: 5100, max: 59_000}))
const mode: fc.Arbitrary<Mode> = fc.oneof(
  {weight: 3, arbitrary: fc.record({kind: kindOf('works')})},
  fc.record({kind: kindOf('drops')}),
  fc.record({kind: kindOf('silent')}), // the connection is dead, and nobody says so
  fc.record({kind: kindOf('useless')}), // accepted, but the engine doesn't get any further with it
  fc.record({kind: kindOf('unreadable')}), // for the engine that's a failure
  {weight: 2, arbitrary: fc.record({kind: kindOf('refuses'), after: takes})},
  fc.record({kind: kindOf('breaks off waiting'), after: fc.integer({min: 6000, max: 25_000})}), // as some proxies do
  fc.record({kind: kindOf('refuses more'), than: fc.constantFrom(19, 99, 199), after: takes}),
)
const phase = fc.record({rooms: mode, keys: mode, lasts: fc.oneof(fc.integer({min: 1000, max: 30_000}), fc.integer({min: 60_000, max: 400_000}))})
const story = fc.record({
  phases: fc.array(phase, {minLength: 1, maxLength: 5}),
  lastRoom: fc.constantFrom(0, 9, 19, 60, 299, 999),
  /** How long it takes until there's news again. */
  quiet: fc.array(fc.oneof(fc.integer({min: 300, max: 3000}), fc.integer({min: 10_000, max: 60_000})), {minLength: 1, maxLength: 12}),
  /** How long the engine takes to find out that the server is there. */
  checks: fc.array(fc.oneof(fc.constant(0), fc.integer({min: 1, max: 20_000})), {minLength: 1, maxLength: 5}),
  /** After how long somebody opens a room, for which the engine gives up what it asks for rooms and asks anew. */
  opens: fc.array(fc.integer({min: 100, max: 100_000}), {maxLength: 5}),
})

const OPENED = new Error('a room was opened')
const OTHER_FAILED = new Error('the other one failed')
const sleep = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms) })
const REASONABLE_WAIT_MS = 15_000
const LONGEST_REQUEST_MS = 60_000
/** What was asked to wait for news and is open for that long does wait. */
const WAITING_MS = 5000

/** How a sync is doing. */
interface Doing {
  position: number
  /** How many ended in a row without getting it on. */
  inVain: number
  /** One was open for longer than any server waits for news. */
  hung: boolean
  /** When the server got the one that's open. */
  openSince: number
  /** It was said to fail, and has got through its whole list since, but the server hasn't waited for news yet. */
  isInDoubt: boolean
  /** When each of those was, in the last minute. */
  times: number[]
  /** How many answers in a row were for nothing more than before, and brought nothing. */
  useless: number
  /** How far down the list those went, where waiting for news is the last step. */
  furthest: number
  /** When the server has something new for it. */
  newsAt: number
  last: 'news' | 'nothing' | 'waited' | 'unreadable' | null
}

fuzz('says that messages aren’t arriving exactly while they aren’t, whatever becomes of the keys, and holds up nobody who gets on', 60, fc.asyncProperty(story, async ({phases, lastRoom, quiet, checks, opens}) => {
  vi.useFakeTimers()
  const wrong = new Set<string>()
  const began = Date.now()
  const taker = <T,>(all: readonly T[]) => { let i = 0; return () => all[i++ % all.length] }
  const [nextQuiet, nextCheck] = [taker(quiet), taker(checks)]
  const ends = phases.map((_, i) => began + phases.slice(0, i + 1).reduce((sum, {lasts}) => sum + lasts, 0))
  const modeOf = (name: string): Mode => {
    const now = phases[ends.findIndex(end => Date.now() < end)] as typeof phases[number] | undefined
    return now ? now[name === ROOMS ? 'rooms' : 'keys'] : {kind: 'works'}
  }

  let told: SyncState = 'fine'
  let calledStuck = 0
  let heard: boolean | null = null
  const [rooms, keys] = Array.from({length: 2}, (): Doing => ({position: 0, inVain: 0, hung: false, openSince: Infinity, isInDoubt: false, times: [], newsAt: began + nextQuiet(), useless: 0, furthest: 0, last: null}))
  const doing = (name: string) => (name === ROOMS ? rooms : keys)
  const check = () => {
    if (told === 'failing' && rooms.inVain < 4 && !rooms.hung && !rooms.isInDoubt && Date.now() < rooms.openSince + LONGEST_REQUEST_MS) wrong.add('messages arrive, and it says that they don’t')
    if (told === 'fine' && (rooms.inVain > 6 || rooms.hung) && Date.now() < rooms.openSince + WAITING_MS) wrong.add('messages don’t arrive, and nobody says so')
  }
  const getsOn = (state: Doing) => {
    // Then the server works again, and the other may ask at once.
    if (state.inVain > 2) (state === rooms ? keys : rooms).times = []
    Object.assign(state, {inVain: 0, hung: false, useless: 0, furthest: 0, isInDoubt: false, times: []})
  }

  const serve = async (name: string, reach: number, waits: boolean, signal: AbortSignal): Promise<Response> => {
    const wait = (ms: number) => new Promise<void>((resolve, reject) => {
      const timer = ms === Infinity ? undefined : setTimeout(resolve, ms)
      signal.addEventListener('abort', () => {
        clearTimeout(timer)
        reject(signal.reason as Error)
      })
    })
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
    if (now.kind === 'unreadable') {
      await wait(20)
      return Response.json('unreadable')
    }
    const state = doing(name)
    await wait(now.kind === 'useless' || !waits ? 20 : Math.max(20, Math.min(state.newsAt - Date.now(), 30_000)))
    if (now.kind === 'useless' || state.newsAt > Date.now()) return Response.json(now.kind !== 'useless' && waits ? 'waited' : 'nothing')
    state.newsAt = Date.now() + nextQuiet()
    return Response.json('news')
  }
  const fetch = brakeSyncs(async input => {
    const {signal, url} = input as Request
    signal.throwIfAborted()
    const [name, reach, timeout, since] = ['of', 'reach', 'timeout', 'since'].map(key => new URL(url).searchParams.get(key)!)
    const state = doing(name)
    check()
    if (state.inVain === 0 && Date.now() > Number(since)) wrong.add('held up, although it gets on')
    // While the server waits for news, it would bring some.
    const held = timeout !== '0' ? setTimeout(getsOn, WAITING_MS, state) : undefined
    const hanging = setTimeout(() => wrong.add('waits for ever'), LONGEST_REQUEST_MS + 1)
    state.openSince = Date.now()
    return serve(name, Number(reach), timeout !== '0', signal).finally(() => {
      clearTimeout(held)
      clearTimeout(hanging)
    })
  }, state => {
    if (state === 'stuck') {
      calledStuck++
      if (rooms.useless < 4 && keys.useless < 4) wrong.add('called stuck without answers')
    } else told = state
    check()
  }, answered => { heard = answered })

  const failsToGetOn = (state: Doing) => {
    state.inVain++
    state.times = [...state.times.filter(at => at > Date.now() - 60_000), Date.now()]
    if (state.times.length > 20) wrong.add('asks again and again without getting anywhere')
  }

  let isOver = false
  const inFlight = new Map<string, AbortController>()
  const ask = async (name: string, reach: number, waits: boolean): Promise<'answered' | 'failed' | 'opened' | 'stopped'> => {
    const state = doing(name)
    const gotOn = state.last === 'news' || state.last === 'waited'
    const step = waits ? Infinity : reach
    const isFurther = state.useless > 0 && step > state.furthest
    if (gotOn) getsOn(state)
    else if (isFurther) Object.assign(state, {useless: 0, furthest: 0})
    else if (state.last) failsToGetOn(state)
    state.openSince = Infinity
    const [mustBeStuck, before] = [state.useless >= 4, calledStuck]
    const abort = new AbortController()
    inFlight.set(name, abort)
    const since = Date.now()
    const lists = name === ROOMS ? {all_rooms: {ranges: [[0, reach]]}} : {}
    const response = await fetch(`https://x/_matrix/client/unstable/org.matrix.simplified_msc3575/sync?pos=${state.position}&timeout=${waits ? 30_000 : 0}&of=${name}&reach=${reach}&since=${since}`,
      {method: 'POST', body: JSON.stringify({conn_id: name, lists}), signal: abort.signal}).catch(() => null)
    if (mustBeStuck && calledStuck === before) wrong.add('stuck, and nobody says so')
    if (response?.ok) {
      const brought = await response.json() as NonNullable<Doing['last']>
      if (brought === 'news') state.position++
      else if (brought !== 'waited') Object.assign(state, {useless: state.useless + 1, furthest: Math.max(state.furthest, step)})
      state.last = brought
      return brought === 'unreadable' ? 'failed' : 'answered'
    }
    state.last = null
    const {reason} = abort.signal as {reason?: unknown}
    const isGivenUp = reason === OPENED || reason === OTHER_FAILED
    if (!isGivenUp) {
      Object.assign(state, {useless: 0, furthest: 0, hung: state.hung || Date.now() >= state.openSince + LONGEST_REQUEST_MS})
      failsToGetOn(state)
    } else if (waits && isFurther) Object.assign(state, {inVain: 0, isInDoubt: told === 'failing'})
    if (name === ROOMS && !response && !abort.signal.aborted && heard !== false) wrong.add('there was no answer, and it says that there was one')
    return reason === OPENED ? 'opened' : isGivenUp ? 'stopped' : 'failed'
  }
  /** Until one isn't answered, of either sync. */
  const run = async (name: string, reach: number, waits: boolean, round: {isOver: boolean}) => {
    let isGrowing = false
    for (;;) {
      const outcome = await ask(name, reach, waits)
      if (outcome === 'failed') {
        round.isOver = true
        inFlight.get(name === ROOMS ? 'encryption' : ROOMS)?.abort(OTHER_FAILED)
      }
      if (round.isOver || isOver) return
      if (outcome === 'opened') continue
      if (isGrowing && reach >= lastRoom) waits = true
      else if (!waits) reach = Math.min(isGrowing ? reach + 100 : 99, lastRoom)
      isGrowing = true
    }
  }
  const engine = async () => {
    while (!isOver) {
      const round = {isOver: false}
      await Promise.all([run(ROOMS, 19, false, round), run('encryption', 0, true, round)])
      await sleep(nextCheck())
    }
  }
  const visitor = async () => {
    for (const after of opens) {
      await sleep(after)
      inFlight.get(ROOMS)?.abort(OPENED)
    }
  }
  try {
    const all = Promise.all([engine(), visitor()])
    await vi.advanceTimersByTimeAsync(ends.at(-1)! - began + LONGEST_REQUEST_MS + REASONABLE_WAIT_MS + Math.max(...checks) + 30_000)
    expect([...wrong].join('; ')).toBe('')
    expect([told, heard], 'after a while in which all works').toEqual(['fine', true])
    isOver = true
    inFlight.forEach(abort => abort.abort(OTHER_FAILED))
    await vi.advanceTimersByTimeAsync(500_000)
    await all
  } finally {
    vi.useRealTimers()
  }
}))
