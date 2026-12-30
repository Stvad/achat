import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {EngineError} from '@/engine/engine'
import {fuzz, mostly} from '@/fuzz.testing'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createReading} from './reading'

// Somebody reads on in threads and rooms, and now and then changes whether others may see how far they've read, while the
// engine and the server are slow or fail, and achat is closed and opened again. Others never see what was read while that was
// off, no thread goes back to an earlier place, and in the end the server knows how far each thread was read, unless
// it must not be told.
//
// The engine is taken to get to its calls in the order they came. A mark sent while a choice is on its way counts as one that
// others see.

const ROOM = '!r:x'
const THREADS = ['$one', '$two']

type Step = {act: 'read'; where: number; upTo: number} | {act: 'find out' | 'mark' | 'again' | 'reopen' | 'wait'} | {act: 'share'; on: boolean} | {act: 'answer'; which: number; ok: boolean} | {act: 'lose'; which: number}
const step: fc.Arbitrary<Step> = fc.oneof(
  {weight: 4, arbitrary: fc.record({act: fc.constant('read' as const), where: fc.nat(THREADS.length), upTo: fc.nat(9)})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('share' as const), on: fc.boolean()})},
  {weight: 6, arbitrary: fc.record({act: fc.constant('answer' as const), which: fc.nat(9), ok: mostly})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('lose' as const), which: fc.nat(9)})},
  {weight: 3, arbitrary: fc.constantFrom<Step>({act: 'find out'}, {act: 'mark'}, {act: 'again'}, {act: 'reopen'}, {act: 'wait'})},
)

const refused = () => new EngineError('request', JSON.stringify({code: 'unavailable'}))
const numberOf = (eventId: string) => Number(eventId.split(' ')[1])

const createWorld = () => {
  localStorage.clear()
  /** What was sent to the server, one after the other, and whether it said that it arrived. Null is the room itself. */
  const told: {threadId: string | null; eventId: string; isPublic: boolean; hasArrived: boolean}[] = []
  const leaked: typeof told = []
  /** What was read while others might see it, so far. */
  const shared = new Set<string>()
  const open = () => {
    let [isPublic, isClosed] = [false, false] // the engine keeps it to itself until told
    const waiting: {isChoice: boolean; end: (ok: boolean) => void}[] = []
    const later = (isChoice: boolean, done: () => void) => new Promise<null>((resolve, reject) => waiting.push({isChoice, end: ok => {
      if (!ok) return reject(refused())
      done()
      resolve(null)
    }}))
    const {engine} = fakeEngine({
      account: {setReadReceipts: ({public: on}: {public: boolean}) => later(true, () => { isPublic = on })},
      timeline: {markRead: ({event_id: eventId, thread_root: threadId = null}: {event_id: string; thread_root?: string | null}) => {
        if (isClosed) return new Promise(() => {})
        // While a choice is on its way to the engine, nobody can be sure which one this goes by.
        const mark = {threadId, eventId, isPublic: isPublic || waiting.some(({isChoice}) => isChoice), hasArrived: false}
        if (mark.isPublic && !shared.has(eventId)) leaked.push(mark)
        told.push(mark)
        return later(false, () => { mark.hasArrived = true })
      }},
    })
    const reading = createReading({engine, changed: async () => {}, onDispose: () => {}, userId: '@me:x', rooms: () => [{room_id: ROOM, state: 'joined'}]} as unknown as ChatCore, () => ({}) as never, () => undefined, {
      threadsSince: async () => ({at: 0, isGuess: false}), onThreadRead: () => {}, isBefore: (eventId, other) => numberOf(eventId) < numberOf(other), missedIn: () => null,
    })
    return {
      reading, share: (on: boolean) => reading.inside(() => null).share({reading: on}),
      isWaiting: () => waiting.length > 0,
      /** Choices are answered in their order. */
      answer: (which: number, ok: boolean) => {
        const pick = which % (waiting.length || 1)
        const at = waiting[pick]?.isChoice ? waiting.findIndex(({isChoice}) => isChoice) : pick
        waiting.splice(at, 1).forEach(({end}) => end(ok))
      },
      /** The answer to a mark never comes. */
      lose: (which: number) => {
        const marks = waiting.filter(({isChoice}) => !isChoice)
        if (marks.length) waiting.splice(waiting.indexOf(marks[which % marks.length]), 1)
      },
      close: () => {
        isClosed = true
        waiting.length = 0
      },
    }
  }
  return {told, shared, leaked, open}
}

fuzz('others never see what was read in private, and the server learns of the rest and is never led back', 600, fc.asyncProperty(fc.array(step, {maxLength: 40}), async steps => {
  vi.useFakeTimers()
  try {
    const {told, shared, leaked, open} = createWorld()
    let achat = open()
    let mayShare = true
    /** What was sent before achat was opened this time. */
    let before: typeof told = []
    const settle = () => vi.advanceTimersByTimeAsync(0)
    /** How far each thread was read, and whether others might see that. */
    const furthest = new Map<string, {eventId: string; mayShare: boolean}>()
    /** Somebody presses a button that first has to find out what there is to mark. */
    let pressed = {mark: achat.reading.marking(), mayShare}
    const read = ({mark, mayShare: mayBeSeen}: typeof pressed, where: number, upTo: number) => {
      const threadId = THREADS[where] ?? null
      const eventId = `$in${where} ${upTo}`
      // Opened again, achat shows nothing as new that the server has heard of.
      if (before.some(mark => mark.hasArrived && mark.threadId === threadId && numberOf(mark.eventId) >= upTo)) return
      if (mayBeSeen) shared.add(eventId)
      if (threadId !== null && upTo >= numberOf(furthest.get(threadId)?.eventId ?? '$ -1')) furthest.set(threadId, {eventId, mayShare: mayBeSeen})
      mark(ROOM, threadId, {eventId, at: upTo}).catch(() => {})
    }
    let last = {where: 0, upTo: 0}
    for (const step of steps) {
      if (step.act === 'read') read({mark: achat.reading.marking(), mayShare}, (last = step).where, step.upTo)
      else if (step.act === 'find out') pressed = {mark: achat.reading.marking(), mayShare}
      else if (step.act === 'mark') read(pressed, last.where, last.upTo + 1)
      else if (step.act === 'share') achat.share(mayShare = step.on).catch(() => {})
      else if (step.act === 'answer') achat.answer(step.which, step.ok)
      else if (step.act === 'lose') achat.lose(step.which)
      else if (step.act === 'again') achat.reading.tellAgain()
      else if (step.act === 'wait') await vi.advanceTimersByTimeAsync(31_000)
      else {
        achat.close()
        before = [...told]
        achat = open()
        pressed = {mark: achat.reading.marking(), mayShare}
      }
      await settle()
    }
    for (let round = 0; round < 3; round++) {
      await vi.advanceTimersByTimeAsync(31_000) // whatever will never be answered has been given up by then
      achat.reading.tellAgain()
      await settle()
      for (let i = 0; achat.isWaiting(); i++) {
        expect(i, 'it goes on asking').toBeLessThan(500)
        achat.answer(0, true)
        await settle()
      }
    }

    // Nobody has heard of any of it from the server, which can leave out what was read in a thread.
    const opened = open().reading
    for (const [threadId, {eventId}] of furthest) expect(opened.readHere(ROOM, threadId)?.eventId, `how far ${threadId} was read, after opening achat again`).toBe(eventId)

    expect(leaked, 'seen by others, though read in private').toEqual([])
    for (const threadId of THREADS) {
      const marks = told.filter(mark => mark.threadId === threadId)
      const places = marks.map(({eventId}) => numberOf(eventId))
      expect(places, 'each at least as far as the one before').toEqual(places.toSorted((a, b) => a - b))
      const mine = furthest.get(threadId)
      // An earlier place that others might see isn't told then either: only one is kept for each thread.
      if (mine && (mine.mayShare || !mayShare)) expect(marks.filter(({hasArrived}) => hasArrived).at(-1)?.eventId, `how far ${threadId} was read`).toBe(mine.eventId)
    }
  } finally {
    vi.useRealTimers()
    localStorage.clear()
  }
}))
