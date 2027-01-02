import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {EngineError} from '@/engine/engine'
import type {ReactionGroup, TimelineItemView} from '@/engine/generated/protocol'
import {fuzz} from '@/fuzz.testing'
import type {Message} from './api'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {createOwnReactions} from './ownReactions'
import {toReactions} from './reactions'

// One message, on which this person clicks the same few reactions, fast or slowly, here and now and then on another device,
// while others react to it, too. The engine sends one thing after another, and its list hears of what became of that a moment
// later. In between, taking a reaction back does nothing (matrix-rust-sdk, `toggle_reaction_local`). The server refuses a
// second reaction that's the same. After a gap in syncing, the list starts over.

const [ME, ROOM, ID] = ['@me:x', '!r:x', '$m']
const KEYS = ['👍', '❤️'] as const
type Key = typeof KEYS[number]
const ACTS = ['click', 'click', 'click', 'click', 'server', 'server', 'hear', 'hear', 'sync', 'other', 'elsewhere', 'elsewhere', 'restart', 'wait', 'wait'] as const
const step = fc.record({act: fc.constantFrom(...ACTS), key: fc.constantFrom(...KEYS), ms: fc.constantFrom(0, 5, 30, 100, 400, 2000)})
/** This person's reaction as the engine has it. */
interface Own {is: 'waiting' | 'sending' | 'known'; nr: number}
interface Ways {
  /** Whether the server refuses every reaction. */
  refuses?: boolean
  /** Whether the answer to a call is that it failed, if the reaction was clicked again meanwhile. It's done all the same. */
  failsLate?: boolean
  /** Whether the room's usual list has the message. If only a thread or an older place has, the engine asks the server each time, and its list hears of it by sync. */
  isInRoom?: boolean
  /** How long the engine takes to answer after it has done it, and how long its list takes to show that. */
  answersAfter?: number
  showsAfter?: number
  /** How far what the server says is behind what it has. */
  lag?: number
}
const DUPLICATE = new EngineError('messages.react', JSON.stringify({code: 'failed', report: {frames: [], http: {status: 400, errcode: 'M_DUPLICATE_ANNOTATION', message: null, body: null, url: null}}}))
/** By number. Remembers how it was. */
class OnServer extends Map<number, Key> {
  private past: {at: number; all: ReadonlyMap<number, Key>}[] = []
  override set(nr: number, key: Key) {
    super.set(nr, key)
    this.past.push({at: Date.now(), all: new Map([...this])})
    return this
  }
  override delete(nr: number) {
    const isGone = super.delete(nr)
    this.past.push({at: Date.now(), all: new Map([...this])})
    return isGone
  }
  before(ms: number): ReadonlyMap<number, Key> {
    return ms ? this.past.findLast(({at}) => at <= Date.now() - ms)?.all ?? new Map<number, Key>() : this
  }
}
const after = (ms: number) => new Promise(resolve => { setTimeout(resolve, ms) })
/** Until then, clicks count as fast. */
const FAST_MS = 10_000

const play = async (steps: readonly {act: typeof ACTS[number]; key: Key; ms: number}[], {refuses = false, failsLate = false, isInRoom = true, answersAfter = 0, showsAfter = 0, lag = 0}: Ways) => {
  vi.useFakeTimers()
  try {
    let nr = 0
    const own = new Map<Key, Own>()
    const others = new Map<Key, string[]>(KEYS.map(key => [key, []]))
    const there = new OnServer()
    const isThere = (key: Key) => [...there.values()].includes(key)
    const numberOf = (key: Key, all: ReadonlyMap<number, Key> = there) => [...all].find(([, one]) => one === key)?.[0]
    let queue: {nr: number; key: Key; isTakenBack: boolean}[] = []
    /** What the engine hears next, within a few seconds even on a busy phone, and what's to be removed once the server has it. */
    const [news, removals]: (() => void)[][] = [[], []]
    const tellEngine = (act: () => void) => {
      news.push(act)
      setTimeout(() => {
        while (news.includes(act)) news.shift()!()
      }, 3000)
    }

    const reactionsNow = (): ReactionGroup[] => KEYS.flatMap(key => {
      const senders = [...others.get(key)!, ...(own.has(key) ? [ME] : [])]
      return senders.length ? [{key, senders}] : []
    })
    let now: TimelineItemView = item('m', {event_id: ID})
    /** Whether the usual list has the message. After a gap it starts over, and loads the older ones again. */
    let isLoaded = true
    const tellPage = () => emit({type: 'timeline_diff', subscription: 1, diffs: []})
    const show = () => {
      now = {...now, reactions: reactionsNow()}
      tellPage()
    }

    /** How often each was clicked here. */
    const clickedAs = new Map<Key, number>()
    /** How often the engine was told of the last click on each, and when last. */
    const toldOf = new Map<Key, {times: number; at: number}>()
    /** How many calls the engine is at. */
    let calls = 0
    const react = async (key: Key) => {
      await after(3)
      if (!isInRoom || !isLoaded) {
        const found = numberOf(key, there.before(lag))
        await after(answersAfter)
        if (refuses) throw new Error('refused')
        if (found === undefined && isThere(key)) throw DUPLICATE
        if (found !== undefined) there.delete(found)
        else there.set(++nr, key)
        return null
      }
      const mine = own.get(key)
      if (!mine) {
        own.set(key, {is: 'waiting', nr: ++nr})
        queue.push({nr, key, isTakenBack: false})
      } else if (mine.is === 'known') {
        own.delete(key)
        const {nr: gone} = mine
        removals.push(() => there.delete(gone))
      } else {
        const waiting = queue.find(one => one.nr === mine.nr)
        if (waiting && mine.is === 'waiting') queue = queue.filter(one => one !== waiting)
        else if (waiting) waiting.isTakenBack = true
        else { // the server has it already, and the engine doesn't know that yet
          await after(answersAfter)
          return null
        }
        own.delete(key)
      }
      if (showsAfter) setTimeout(show, showsAfter)
      else show()
      await after(answersAfter)
      return null
    }
    const {engine, emit} = fakeEngine({messages: {
      react: ({key}: {key: Key}) => {
        calls++
        toldOf.set(key, {times: (toldOf.get(key)?.times ?? 0) + 1, at: Date.now()})
        const click = clickedAs.get(key)
        return react(key).then(answer => {
          if (failsLate && clickedAs.get(key) !== click) throw new Error('an earlier call failed')
          return answer
        }).finally(() => { calls-- })
      },
      reactionEventIds: async ({key}: {key: Key}) => (numberOf(key, there.before(lag)) === undefined ? [] : ['$r']),
    }})
    const server = () => {
      if (removals.length) return removals.shift()!()
      const [first] = queue
      if (!first) return
      const mine = own.get(first.key)
      if (mine?.nr === first.nr && mine.is === 'waiting') return void own.set(first.key, {is: 'sending', nr: first.nr})
      queue.shift()
      if (refuses || isThere(first.key)) {
        tellEngine(() => {
          if (own.get(first.key)?.nr === first.nr) own.delete(first.key)
          show()
        })
        return
      }
      there.set(first.nr, first.key)
      if (first.isTakenBack) removals.push(() => there.delete(first.nr))
      tellEngine(() => {
        if (own.get(first.key)?.nr === first.nr) own.set(first.key, {is: 'known', nr: first.nr})
      })
    }
    /** Brings what the server has. It can still have what's being removed. */
    const sync = () => {
      for (const key of KEYS) {
        const [found, mine] = [numberOf(key), own.get(key)]
        if (found !== undefined && !mine) own.set(key, {is: 'known', nr: found})
        else if (found === undefined && mine?.is === 'known') own.delete(key)
      }
      show()
    }
    const restart = () => {
      if (!isLoaded) return
      isLoaded = false
      own.clear()
      tellPage()
      setTimeout(() => {
        isLoaded = true
        sync()
      }, 700)
    }

    const endings: (() => void)[] = []
    const reactions = createOwnReactions({engine, userId: ME, rooms: () => [], changed: async () => {}, onDispose: (act: () => void) => endings.push(act)} as unknown as ChatCore,
      {inUsual: () => (isInRoom && isLoaded ? now : null), takeBack: async () => false})
    const sendersOf = (key: Key) => reactions.shown(now).reactions.find(one => one.key === key)?.senders ?? []
    const isShown = (key: Key) => sendersOf(key).includes(ME)
    const wanted = new Map<Key, boolean>(KEYS.map(key => [key, false]))
    const flip = (key: Key) => wanted.set(key, !wanted.get(key))
    const clickedAt = new Map<Key, number>()
    const isRecent = (key: Key) => Date.now() - (clickedAt.get(key) ?? -Infinity) < FAST_MS
    const fast = new Set<Key>()
    const elsewhereAt = new Map<Key, number>()
    const click = (key: Key) => {
      // Otherwise it isn't on the screen, or nobody could say what this person wants.
      if (!isLoaded || (isShown(key) !== wanted.get(key) && !refuses)) return
      // Nor does anybody see here what another device did before the server's own look-up does.
      if (Date.now() - (elsewhereAt.get(key) ?? -Infinity) < lag) return
      if (isRecent(key)) fast.add(key)
      else fast.delete(key)
      clickedAt.set(key, Date.now())
      clickedAs.set(key, (clickedAs.get(key) ?? 0) + 1)
      toldOf.delete(key)
      flip(key)
      reactions.toggle({eventId: ID, roomId: ROOM, reactions: toReactions(reactions.shown(now), ME)} as unknown as Message, key).catch(() => {})
    }
    /** Whether the engine was told of a click more than once, because the list was late. It's looked after then as after fast clicks: in the list, what
     *  the second call still does looks the same as what another device does. */
    const isToldAgain = (key: Key) => {
      const {times, at} = toldOf.get(key) ?? {times: 0, at: 0}
      return times > 1 && Date.now() - at < FAST_MS + answersAfter + showsAfter
    }
    /** This person clicks it on another device, where it's shown as it is here. */
    const elsewhere = (key: Key) => {
      const isQuiet = !queue.length && !removals.length && !news.length && !calls && isLoaded && !(fast.has(key) && isRecent(key)) && !isToldAgain(key)
      // Where only the server knows, what it says soon after a click counts as what was so before that: until it has said for a
      // second that the click is there, which can take a few.
      if (!isInRoom && Date.now() - (clickedAt.get(key) ?? -Infinity) < 5000) return
      if (refuses || !isQuiet || isThere(key) !== wanted.get(key) || isShown(key) !== wanted.get(key)) return
      const found = numberOf(key)
      if (found !== undefined) there.delete(found)
      else there.set(++nr, key)
      elsewhereAt.set(key, Date.now())
      flip(key)
    }

    for (const {act, key, ms} of steps) {
      if (act === 'click') click(key)
      else if (act === 'server') server()
      else if (act === 'hear') news.shift()?.()
      else if (act === 'sync') sync()
      else if (act === 'elsewhere') elsewhere(key)
      else if (act === 'restart') restart()
      else if (act === 'other') {
        others.get(key)!.push(`@${others.get(key)!.length}:x`)
        show()
      } else await vi.advanceTimersByTimeAsync(ms)
      for (const each of KEYS) {
        if (!showsAfter) expect(sendersOf(each).filter(id => id !== ME), 'what others did stays').toEqual(others.get(each))
        if (!refuses && fast.has(each) && isRecent(each)) expect(isShown(each), 'after fast clicks it shows the last one at once').toBe(wanted.get(each))
      }
    }
    for (let i = 0; i < 60; i++) {
      server()
      news.shift()?.()
      if (i % 4 === 3) sync()
      await vi.advanceTimersByTimeAsync(250)
    }
    await vi.advanceTimersByTimeAsync(120_000)
    sync()
    for (const key of KEYS) {
      expect(isShown(key), `${key} is shown as the server has it`).toBe(isThere(key))
      expect(isThere(key), `${key} is as it was clicked last`).toBe(refuses ? false : wanted.get(key))
    }
    expect(vi.getTimerCount(), 'it comes to rest').toBe(0)
    endings.forEach(act => act())
  } finally {
    vi.useRealTimers()
  }
}

const steps = fc.array(step, {maxLength: 30})
/** Clicks on the same reaction, with little else in between. */
const fewSteps = fc.array(fc.record({act: fc.constantFrom('click', 'click', 'click', 'wait', 'wait', 'server', 'restart'), key: fc.constant(KEYS[0]), ms: fc.constantFrom(0, 5, 30, 100, 400)}), {minLength: 12, maxLength: 30})
fuzz('ends as it was clicked last, however fast, here and on the server', 300, fc.asyncProperty(steps, all => play(all, {})))
fuzz('does so where the engine takes its time to answer', 150, fc.asyncProperty(steps, fc.constantFrom(200, 1000, 5000), (all, answersAfter) => play(all, {answersAfter})))
fuzz('does so where the list shows it only after the answer', 150, fc.asyncProperty(steps, fc.constantFrom(40, 400, 2000), (all, showsAfter) => play(all, {showsAfter})))
fuzz('does so in a thread that goes further back than the room has loaded', 150, fc.asyncProperty(steps, fc.constantFrom(0, 100, 1500), (all, answersAfter) => play(all, {isInRoom: false, answersAfter})))
fuzz('does so there while the server says what was so a moment ago', 150, fc.asyncProperty(steps, fc.constantFrom(20, 100, 250, 500), (all, lag) => play(all, {isInRoom: false, lag})))
fuzz('does so when a call fails that was for an earlier click', 300, fc.asyncProperty(fewSteps, fc.constantFrom(200, 1000, 5000), (all, answersAfter) => play(all, {failsLate: true, answersAfter})))
fuzz('shows no reaction that the server refuses', 100, fc.asyncProperty(steps, all => play(all, {refuses: true})))
