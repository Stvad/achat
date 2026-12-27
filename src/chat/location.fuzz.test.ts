import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {createAnswers, fuzz, mostly} from '@/fuzz.testing'
import type {ChatCore} from './core'
import {createLocation} from './location'

// The choice about the place, which goes to the server and comes back later, and which other devices change too.

/** `atOnce`: everything is answered before the next step. `isLost`: it was saved, but the answer didn't get here. */
type Step = {kind: 'choose'; keep: boolean; atOnce: boolean} | {kind: 'elsewhere'; keep: boolean} | {kind: 'send'; atOnce: boolean} | {kind: 'sync' | 'minute' | 'clock back'}
  | {kind: 'save'; pick: number; ok: boolean; isLost: boolean} | {kind: 'read'; pick: number; ok: boolean}
const step: fc.Arbitrary<Step> = fc.oneof(
  {weight: 3, arbitrary: fc.record({kind: fc.constant('choose' as const), keep: fc.boolean(), atOnce: fc.boolean()})},
  {weight: 2, arbitrary: fc.record({kind: fc.constant('elsewhere' as const), keep: fc.boolean()})},
  {weight: 4, arbitrary: fc.record({kind: fc.constant('send' as const), atOnce: fc.boolean()})},
  {weight: 4, arbitrary: fc.record({kind: fc.constant('sync' as const)})},
  {weight: 1, arbitrary: fc.record({kind: fc.constantFrom('minute' as const, 'clock back' as const)})},
  {weight: 3, arbitrary: fc.record({kind: fc.constant('save' as const), pick: fc.nat(3), ok: mostly, isLost: mostly.map(not => !not)})},
  {weight: 2, arbitrary: fc.record({kind: fc.constant('read' as const), pick: fc.nat(3), ok: mostly})},
)

interface Said {
  content: {keep: boolean; id: string}
  isOurs: boolean
}

fuzz('sends a place only if the newest choice says so', 300, fc.asyncProperty(fc.array(step, {maxLength: 40}), async steps => {
  vi.useFakeTimers()
  const settle = () => vi.advanceTimersByTimeAsync(0)
  const [saves, reads] = [createAnswers(), createAnswers()]
  /** What the server got, one after the other. The engine knows the first `synced` of them. */
  const server: Said[] = [{content: {keep: false, id: 'first'}, isOurs: false}]
  let synced = 1
  let isLost = false
  /** The newest choice here: how much was known then, and where it stands in `server` once it's there. */
  let choice: {keep: boolean; knew: number; at: number | null} | null = null
  const {isKept, keep} = createLocation({engine: {rpc: {room_state: {
    accountData: () => {
      const {content} = server[synced - 1]
      return reads.later(() => content)
    },
    setAccountData: ({content}: {content: Said['content']}) => {
      const saved = choice // only the newest is ever sent
      return saves.later(() => {
        if (saved) saved.at ??= server.length
        server.push({content, isOurs: true})
        return isLost
      }).then(lost => { if (lost) throw new Error('the answer got lost') })
    },
  }}}} as unknown as ChatCore)
  const isBack = () => choice === null || (choice.at !== null && choice.at < synced)
  /** Whether a yes is the newest that this device can know of. */
  const mayKeep = () => {
    const newest = server[synced - 1]
    if (isBack()) return newest.content.keep
    // Nobody knows whether what another device said was before the choice here or after it. Then both must be yes.
    const isInDoubt = !newest.isOurs && synced > choice!.knew
    return choice!.keep && (!isInDoubt || newest.content.keep)
  }
  const wrong: string[] = []
  /** Sends that wait for an answer, each with whether it could keep the place at any time since. */
  const waiting = new Set<{could: boolean}>()
  const look = () => waiting.forEach(one => { one.could ||= mayKeep() })
  const send = async () => {
    const one = {could: mayKeep()}
    waiting.add(one)
    const kept = await isKept('!a')
    waiting.delete(one)
    if (kept && (!one.could || (!isBack() && !choice!.keep))) wrong.push(`kept, although the choice here was ${choice?.keep} and the engine knows ${JSON.stringify(server.slice(0, synced))}`)
    return kept
  }
  try {
    for (const now of steps) {
      if (now.kind === 'choose') {
        choice = {keep: now.keep, knew: synced, at: null}
        keep('!a', now.keep).catch(() => {})
      } else if (now.kind === 'elsewhere') server.push({content: {keep: now.keep, id: `elsewhere ${server.length}`}, isOurs: false})
      else if (now.kind === 'send') void send()
      else if (now.kind === 'sync') synced = Math.min(synced + 1, server.length)
      else if (now.kind === 'save') {
        isLost = now.isLost
        saves.answer(now.pick, now.ok)
        isLost = false
      } else if (now.kind === 'read') reads.answer(now.pick, now.ok)
      else if (now.kind === 'minute') await vi.advanceTimersByTimeAsync(60_000)
      else vi.setSystemTime(Date.now() - 3_600_000)
      look()
      await settle()
      if (now.kind === 'choose' && now.atOnce) await saves.answerAll(settle)
      if (now.kind === 'send' && now.atOnce) await reads.answerAll(settle)
      look()
    }
    // With everything working again, both ends agree. Asking is what saves a choice that couldn't be saved.
    let kept: boolean | null = null
    for (let i = 0; i < 3; i++) {
      void send().then(answer => { kept = answer })
      await settle()
      await reads.answerAll(settle)
      await saves.answerAll(settle)
      synced = server.length
      look()
    }
    expect(wrong).toEqual([])
    const {content: {keep: said}, isOurs} = server.at(-1)!
    const chosen = choice as {keep: boolean} | null
    if (isOurs) expect([chosen?.keep, kept]).toEqual([said, said])
    // After a no here, a yes from elsewhere can be the older one.
    else if (!said || chosen?.keep !== false) expect(kept).toBe(said)
  } finally {
    vi.useRealTimers()
  }
}))
