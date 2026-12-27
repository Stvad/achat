import fc from 'fast-check'
import {afterEach, expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Message} from './api'
import {createChanges} from './changes'
import type {ChatCore} from './core'

// One message, edited again and again, while the server is slow, fails or never answers.

const message = {id: '1', eventId: '$x', roomId: '!r:x', mine: true, status: 'sent', kind: 'm.text'} as Message
const NEVER = 1e9

const answer = fc.record({
  after: fc.oneof(fc.nat(3000), fc.constantFrom(0, 3999, 4001, 29_999, 30_001, NEVER)),
  fails: fc.oneof({weight: 4, arbitrary: fc.constant(false)}, fc.constant(true)),
})
const change = fc.record({pause: fc.constantFrom(0, 1, 500, 5000, 31_000), everyone: fc.boolean(), sent: answer, lookedUp: answer, shownAfter: fc.nat(5000)})

const give = <T,>(value: T, {after, fails}: {after: number; fails: boolean}) => new Promise<T>((resolve, reject) => {
  setTimeout(() => (fails ? reject(new Error('refused')) : resolve(value)), after)
})

afterEach(() => void vi.useRealTimers())

fuzz('sends every edit, in the order they were typed, and doesn’t tell everyone twice', 300, fc.asyncProperty(fc.array(change, {minLength: 1, maxLength: 7}), async changesMade => {
  // The runner needs the real rest of the clock.
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  let shown = 'at 8'
  let looking = 0
  const calls: {nr: number; tells: boolean; inTime: boolean}[] = []
  const edit = vi.fn(async ({body, mentions_room}: {body: string; mentions_room: boolean}) => {
    const nr = Number(body.split(' ').at(-1))
    const {sent, shownAfter} = changesMade[nr]
    const call = {nr, tells: mentions_room, inTime: false}
    calls.push(call)
    await give(null, sent)
    call.inTime = sent.after < 26_000 // with the time to look something up
    setTimeout(() => { shown = body }, shownAfter)
  })
  const eventSource = async () => give({source: JSON.stringify({content: {}})}, changesMade[looking++ % changesMade.length].lookedUp)
  const {edit: change} = createChanges({
    engine: {rpc: {messages: {edit}, timeline: {eventSource}}}, item: () => ({content: {kind: 'text', body: shown}} as unknown as TimelineItemView),
  } as unknown as ChatCore, {begin: () => ({handedOver: () => {}, taken: () => {}, tooLong: () => {}, failed: () => {}}), mayWrite: () => true, mayDeleteOthers: () => false})
  for (const [nr, {pause, everyone}] of changesMade.entries()) {
    await vi.advanceTimersByTimeAsync(pause)
    change(message, {body: `${everyone ? '@room ' : ''}at ${nr}`}).catch(() => {})
  }
  await vi.advanceTimersByTimeAsync(changesMade.length * 40_000)

  expect(calls.map(({nr}) => nr)).toEqual(changesMade.map((_, nr) => nr))
  const saysIt = ({nr}: {nr: number}) => changesMade[nr].everyone
  expect(calls.filter(call => call.tells && !saysIt(call))).toEqual([])
  const first = calls.find(saysIt)
  if (first) expect(first.tells, 'the first').toBe(true)
  calls.forEach((call, i) => {
    if (i && saysIt(call) && saysIt(calls[i - 1]) && calls[i - 1].inTime) expect(call.tells, `again in ${i}`).toBe(false)
  })
}))
