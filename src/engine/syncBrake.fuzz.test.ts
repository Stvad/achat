import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {brakeSyncs, type SyncState} from './syncBrake'

// An engine with its two connections, and a server that has good and bad times. As in the engine's
// source (sync_service.rs): when one connection fails it gives up the other, and asks for both again.

type Kind = 'news' | 'quiet' | 'useless' | 'refused' | 'broken' | 'silent'
interface Answer {
  kind: Kind
  ms: number
  /** The engine gives this one up itself after a moment, to ask for a room that was opened. */
  leaves: number | null
}

/** Without an answer for that long, the engine takes the connection for dead (sync_support.rs). */
const SILENCE_MS = 90_000

interface Request extends Answer {
  since: number
  /** When it got to the server. Null as long as the brake holds it. */
  askedAt: number | null
}

const soon = fc.integer({min: 1, max: 900})
const answer = (kind: Kind, ms: fc.Arbitrary<number>) => fc.record({kind: fc.constant(kind), ms, leaves: fc.option(fc.nat(3000), {freq: 12})})
const time = fc.oneof(
  answer('news', soon),
  answer('quiet', fc.constant(30_000)),
  answer('useless', soon), // accepted, but the engine can't do anything with it
  answer('refused', fc.oneof(soon, fc.integer({min: 5000, max: 60_000}))),
  answer('broken', fc.oneof(soon, fc.integer({min: 5000, max: 60_000}))), // no answer at all
  answer('silent', fc.constant(SILENCE_MS + 1)),
)
/** Good and bad times last for a while. */
const times = fc.array(fc.tuple(time, fc.oneof({weight: 4, arbitrary: fc.integer({min: 1, max: 9})}, fc.constantFrom(20, 70))), {minLength: 1, maxLength: 5}).map(all => all.flatMap(([one, count]) => Array.from({length: count}, () => one)))

const OTHER_FAILED = new Error('the other one failed')
const isBad = (kind: Kind) => kind === 'refused' || kind === 'broken' || kind === 'silent'

fuzz('says that messages aren’t arriving for as long as they aren’t, and holds nobody up who gets on', 60, fc.asyncProperty(times, async answers => {
  vi.useFakeTimers()
  const wrong: string[] = []
  const names = ['room-list', 'encryption']
  /** For each connection: how many tries in a row failed, how many got an answer of no use, and how it's doing. */
  const doing = new Map(names.map(name => [name, {failed: 0, useless: 0, sinceProgress: 0, failedAt: 0, failedBefore: 0}]))
  /** When either last got on, which says that the server works again. */
  let gotOnAt = -1
  let told: SyncState = 'fine'
  /** What was last said about whether the server answers about rooms. */
  let heard: boolean | null = null
  let stopped = false
  let calledStuck = 0
  const plan = [...answers]
  const report = (state: SyncState) => {
    const all = [...doing.values()]
    if (state === 'stuck') {
      calledStuck++
      if (!all.some(({useless}) => useless >= 4)) wrong.push('called stuck without answers')
      return
    }
    if (state === 'fine' && all.some(({failed, failedAt}) => failed > 5 && failedAt > gotOnAt)) wrong.push('called fine while nothing arrives')
    if (state === 'failing' && all.every(({sinceProgress}) => sinceProgress < 5)) wrong.push('called failing after a few')
    told = state
  }
  const failed = (name: string) => {
    const state = doing.get(name)!
    Object.assign(state, {failed: state.failed + 1, useless: 0, sinceProgress: state.sinceProgress + 1, failedAt: Date.now(), failedBefore: state.failedAt})
  }
  const answered = (name: string, kind: Kind) => {
    if (kind !== 'useless') [asked, gotOnAt] = [[], Date.now()]
    const state = doing.get(name)!
    Object.assign(state, kind === 'useless' ? {failed: 0, useless: state.useless + 1, sinceProgress: state.sinceProgress + 1} : {failed: 0, useless: 0, sinceProgress: 0})
  }
  const current = new Map<string, Request>()
  let asked: number[] = []
  const fetch = brakeSyncs(async input => {
    const {signal, url} = input as globalThis.Request
    const name = new URL(url).searchParams.get('of')!
    signal.throwIfAborted()
    const request = current.get(name)!
    const {kind, ms} = request
    request.askedAt = Date.now()
    if (doing.get(name)!.sinceProgress === 0 && request.askedAt > request.since) wrong.push('held up, although it gets on')
    // Opening room after room is asking too, but not in vain.
    if (request.leaves === null) asked = [...asked.filter(at => at > Date.now() - 60_000), Date.now()]
    if (asked.length > 50) wrong.push('asks more than 50 times a minute without getting anywhere')
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, ms)
      signal.addEventListener('abort', () => {
        clearTimeout(timer)
        reject(signal.reason as Error)
      })
    })
    if (isBad(kind)) failed(name)
    else answered(name, kind)
    if (kind === 'broken') throw new TypeError('Failed to fetch')
    return new Response('{}', {status: kind === 'refused' ? 504 : 200})
  }, report, answer => { heard = answer })

  const requests = new Map<string, AbortController>()
  const run = async (name: string) => {
    let position = 0
    while (!stopped) {
      const now = plan.shift() ?? {kind: 'quiet' as const, ms: 30_000, leaves: null}
      const request: Request = {...now, since: Date.now(), askedAt: null}
      current.set(name, request)
      const [isStuck, before] = [doing.get(name)!.useless >= 4, calledStuck]
      const abort = new AbortController()
      requests.set(name, abort)
      const leaving = now.kind === 'silent' ? SILENCE_MS : now.leaves
      const timer = leaving === null ? undefined : setTimeout(() => abort.abort(new Error('left')), leaving)
      const response = await fetch(`https://x/_matrix/client/unstable/org.matrix.simplified_msc3575/sync?pos=${position}&timeout=30000&of=${name}`,
        {method: 'POST', body: JSON.stringify({conn_id: name}), signal: abort.signal}).catch(() => null)
      clearTimeout(timer)
      if (isStuck && calledStuck === before) wrong.push('stuck, and nobody says so')
      if (abort.signal.aborted) {
        if (abort.signal.reason === OTHER_FAILED) plan.unshift(now)
        if (request.askedAt !== null && Date.now() - request.askedAt >= 60_000) failed(name) // no server waits for news that long
      } else if (!response?.ok) requests.get(names.find(other => other !== name)!)?.abort(OTHER_FAILED)
      else if (now.kind === 'news') position++
      if (name === 'room-list' && !response?.ok && !abort.signal.aborted && heard !== false) wrong.push('the server failed, and is said to answer')
      const {failed: times, failedBefore} = doing.get(name)!
      if (times > 6 && failedBefore > gotOnAt && told !== 'failing') wrong.push('nothing arrives, and nobody says so')
    }
  }
  try {
    const both = names.map(run)
    for (let i = 0; i < 1000 && plan.length; i++) await vi.advanceTimersByTimeAsync(60_000)
    expect(plan).toEqual([])
    await vi.advanceTimersByTimeAsync(600_000)
    expect(wrong).toEqual([])
    expect([told, heard], 'after a while in which all works').toEqual(['fine', true])
    stopped = true
    await vi.advanceTimersByTimeAsync(120_000)
    await Promise.all(both)
  } finally {
    vi.useRealTimers()
  }
}))
