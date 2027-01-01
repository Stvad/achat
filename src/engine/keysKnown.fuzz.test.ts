// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {sayWhoMayHaveChanged} from './firstNews'
import {askAgainIfOvertaken} from './overtaken'

// Both steps between the engine and the network for questions about keys, with a small model of the engine.

const PEOPLE = ['@alice:x', '@bob:x', '@carol:x']
const ms = fc.constantFrom(0, 1, 20, 300, 3000)
/** How long each request takes there and back, in turn, and whether it's lost on the way back. */
const way = fc.record({there: ms, back: fc.oneof(ms, fc.constantFrom(8000, 15_000)), isLost: fc.constantFrom(false, false, false, false, true)})
const scene = fc.record({
  ways: fc.array(way, {minLength: 4, maxLength: 12}),
  /** Whose keys change, each some time after the one before. */
  changes: fc.array(fc.record({after: ms, who: fc.constantFrom(...PEOPLE)}), {minLength: 1, maxLength: 6}),
  /** Whom achat asks about beside that, as when somebody is being verified. Each some time after the one before, and often at once. */
  looks: fc.array(fc.record({after: ms, who: fc.subarray(PEOPLE, {minLength: 1})}), {maxLength: 12}),
  /** How long the answers to those take, in turn. Mostly long. */
  slow: fc.array(fc.constantFrom(0, 300, 3000, 8000, 15_000, 30_000), {minLength: 1, maxLength: 6}),
  /** When something is sent to all of them. */
  sends: fc.array(ms, {maxLength: 5}),
  /** When the server forgets the position, if it does. */
  forgets: fc.option(fc.constantFrom(1, 50, 2000, 7000), {nil: null}),
})
const pause = (time: number) => new Promise<void>(resolve => { setTimeout(resolve, time) })

fuzz('ends with everybody’s newest keys, in any order of answers', 300, fc.asyncProperty(scene, async ({ways, changes, looks, slow, sends, forgets}) => {
  vi.useFakeTimers()
  try {
    // The server: how often each one's keys changed, and in which order that was.
    const log: string[] = []
    const keysOf = (id: string) => log.filter(who => who === id).length
    let [oldest, requests, beside] = [0, 0, 0]
    /** From then on nothing gets lost any more. */
    const getsBetter = Date.now() + 40_000
    const server: typeof fetch = async (input, init) => {
      const request = new Request(input, init)
      const [{pathname, searchParams}, body] = [new URL(request.url), await request.json() as {device_keys?: object; isBeside?: boolean}]
      const {there, back, isLost} = body.isBeside ? {there: 0, back: slow[beside++ % slow.length]!, isLost: false} : ways[requests++ % ways.length]!
      await pause(there)
      const pos = searchParams.get('pos')
      const answer = pathname.endsWith('/keys/query') ? {device_keys: Object.fromEntries(Object.keys(body.device_keys!).map(id => [id, keysOf(id)]))}
        : pos !== null && Number(pos) < oldest ? null
          : {pos: String(log.length), extensions: {e2ee: {device_lists: {changed: pos === null ? [] : [...new Set(log.slice(Number(pos)))]}}}}
      await pause(back)
      if (isLost && Date.now() < getsBetter) throw new TypeError('lost')
      return answer ? Response.json(answer) : Response.json({errcode: 'M_UNKNOWN_POS'}, {status: 400})
    }

    // The engine. Who changed is `dirty` until an answer to a question from after that has them.
    const ask = sayWhoMayHaveChanged(askAgainIfOvertaken(server))
    const post = (path: string, body: object) => ask(`https://hs.example/_matrix/client/${path}`, {method: 'POST', body: JSON.stringify(body)})
    const [known, dirty] = [new Map<string, number>(), new Map<string, number>()]
    let [marks, pos, isOver] = [0, null as string | null, false]
    const mark = (ids: readonly string[]) => ids.forEach(id => dirty.set(id, ++marks))
    /** Keeps what the answer says. Null if there's none. */
    const lookAt = async (ids: readonly string[], isBeside = false) => {
      const answer = await post('v3/keys/query', {device_keys: Object.fromEntries(ids.map(id => [id, []])), isBeside}).then(got => got.json() as Promise<{device_keys: Record<string, number>}>, () => null)
      return answer && Object.entries(answer.device_keys).map(([id, keys]) => (known.set(id, keys), id))
    }
    const lookAtChanged = async () => {
      const asked = new Map(dirty)
      if (!asked.size) return true
      const found = await lookAt([...asked.keys()])
      found?.forEach(id => { if (dirty.get(id) === asked.get(id)) dirty.delete(id) })
      return !!found
    }
    const news = async () => {
      if (pos === null) mark(PEOPLE)
      const looking = lookAtChanged()
      const answer = await post(`unstable/org.matrix.simplified_msc3575/sync?timeout=0${pos === null ? '' : `&pos=${pos}`}`, {conn_id: 'encryption', extensions: {e2ee: {enabled: true}}}).catch(() => null)
      const got = answer?.ok ? await answer.json() as {pos: string; extensions: {e2ee: {device_lists: {changed: string[]}}}} : null
      await looking // it takes in the news only after that
      if (got) mark(got.extensions.e2ee.device_lists.changed)
      if (answer) pos = got?.pos ?? null
    }
    const older: string[] = []
    const send = async () => {
      const [asked, before] = [[...dirty.keys()], PEOPLE.map(keysOf)]
      if (!await lookAtChanged()) return // then it isn't sent yet
      PEOPLE.forEach((id, i) => { if (asked.includes(id) && (known.get(id) ?? -1) < before[i]!) older.push(id) })
    }

    const all = [
      (async () => { while (!isOver) { await news(); await pause(500) } })(),
      (async () => { for (const {after, who} of changes) { await pause(after); log.push(who) } })(),
      (async () => { for (const {after, who} of looks) { await pause(after); void lookAt(who, true) } })(),
      (async () => { for (const after of sends) { await pause(after); void send() } })(),
    ]
    if (forgets !== null) setTimeout(() => { oldest = log.length + 1 }, forgets)
    if (forgets !== null) setTimeout(() => { oldest = 0 }, forgets + 8000)
    await vi.advanceTimersByTimeAsync(200_000)
    isOver = true
    await vi.runAllTimersAsync()
    await Promise.all(all)
    expect({known: Object.fromEntries(known), older}).toEqual({known: Object.fromEntries(PEOPLE.map(id => [id, keysOf(id)])), older: []})
  } finally {
    vi.useRealTimers()
  }
}))
