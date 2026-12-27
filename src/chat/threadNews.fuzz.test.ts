import fc from 'fast-check'
import {afterEach, beforeEach, expect, vi} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {fuzz} from '@/fuzz.testing'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import type {ReadUpTo} from './reading'
import {createThreadNews} from './threadNews'

const [ROOM, ME] = ['!r:x', '@me:x']
const ROOTS = ['$first', '$second']

interface Said {
  id: string
  at: number
  thread: string | null
  /** A step is what a program says in passing. */
  kind: 'answer' | 'step'
  own: boolean
  locked: boolean
  deleted: boolean
  /** Whether it was an answer from the beginning. An edit notifies nobody. */
  notifies: boolean
}

const seldom = fc.nat(9).map(n => n === 9)
const say = fc.record({do: fc.constant('say' as const), thread: fc.constantFrom(ROOTS[0], ...ROOTS, null), kind: fc.constantFrom('answer' as const, 'step' as const, 'step' as const), own: seldom, locked: seldom})
const command = fc.oneof(
  {weight: 10, arbitrary: say},
  {weight: 10, arbitrary: fc.record({do: fc.constantFrom('engine hears' as const, 'list hears' as const, 'draw' as const, 'wait' as const, 'settle' as const)})},
  {weight: 2, arbitrary: fc.record({do: fc.constant('read' as const), thread: fc.constantFrom(...ROOTS), here: fc.boolean()})},
  {weight: 3, arbitrary: fc.record({do: fc.constantFrom('engine keeps' as const, 'list starts over' as const, 'load older' as const), count: fc.integer({min: 1, max: 5})})},
  {weight: 2, arbitrary: fc.record({do: fc.constantFrom('close' as const, 'open' as const)})},
  {weight: 3, arbitrary: fc.record({do: fc.constantFrom('edit' as const, 'delete' as const, 'unlock' as const), which: fc.nat(20)})},
)
type Command = typeof command extends fc.Arbitrary<infer T> ? T : never
/** `before` is there when the room opens, and `read` how much of it was read in the first thread, if anything. */
const story = fc.record({
  before: fc.array(say, {maxLength: 8, size: 'max'}), read: fc.option(fc.nat(8)), commands: fc.array(command, {maxLength: 25, size: 'max'}), beginning: fc.integer({min: 0, max: 8}), notifies: seldom,
})
type Story = typeof story extends fc.Arbitrary<infer T> ? T : never

/** Lets everything that was asked be answered. */
const settle = () => new Promise(resolve => setImmediate(resolve))

/** A room with two threads, on a server whose clock is right. The engine and the room's list hear of things in their own time. */
const play = async ({before, read, commands, beginning, notifies}: Story, stepsAre: 'notice' | 'text') => {
  const all: Said[] = ROOTS.map((id, i) => ({id, at: i + 1, thread: null, kind: 'answer', own: false, locked: false, deleted: false, notifies: false}))
  const receipts = new Map<string, number>()
  const readHere = new Map<string, ReadUpTo>()
  const engine = {knows: all.length, keeps: Infinity}
  const list = {from: 0, to: all.length, isOpen: true, wasDrawn: false}

  const show = ({id, at, thread, kind, own, locked, deleted}: Said): TimelineItemView => item(id, {
    event_id: id, timestamp: at, is_own: own, sender: own ? ME : '@b:x', thread_root: locked ? null : thread,
    content: deleted ? {kind: 'redacted'} : locked ? {kind: 'unable_to_decrypt'} : {kind: 'message', msgtype: kind === 'step' ? stepsAre : 'text', body: id, html: null, edited: false},
  })
  const marker = item('marker', {event_id: null, timestamp: 0, row: 'read_marker', content: {kind: 'read_marker'}})
  const itemsIn = () => (list.isOpen ? [marker, ...all.slice(list.from, list.to).map(show)] : [])
  const inThread = (thread: string) => all.filter(one => one.thread === thread && !one.deleted)
  const isUnread = ({at, own, thread}: Said) => !own && at > (receipts.get(thread!) ?? beginning)
  /** After a gap in syncing the engine has only the newest of a thread. */
  const counted = (thread: string) => inThread(thread).filter(({at, locked}) => at <= engine.knows && !locked).slice(-engine.keeps).filter(isUnread)
  const toNotify = (thread: string) => counted(thread).filter(one => notifies && one.notifies)

  const {engine: fake, emit} = fakeEngine({
    notifications: {inbox: async () => ({has_more: false, items: ROOTS.flatMap(toNotify).map(({id, at, thread}) => ({room_id: ROOM, event_id: id, thread_root: thread, sender: '@b:x', ts: at, highlight: false, read: false}))})},
    timeline: {
      unreadDiagnostics: async () => ({main: {receipt_event_id: null}, threads: ROOTS.map(thread => {
        const read = receipts.get(thread)
        return {root_event_id: thread, highlight: 0, ...(read === undefined ? {receipt_event_id: null, unread: 0, notifying: 0}
          : {receipt_event_id: all[read - 1].id, receipt_timestamp: read, unread: counted(thread).length, notifying: toNotify(thread).length})}
      })}),
      listThreads: async () => ({next_batch: null, roots: ROOTS.map((thread, i) => {
        const last = inThread(thread).at(-1)
        return {...show(all[i]), thread_summary: last ? {num_replies: 1, latest_event_id: last.id, latest_timestamp: last.at, latest_sender: last.own ? ME : '@b:x'} : null}
      })}),
    },
  })
  const news = createThreadNews({engine: fake, userId: ME, changed: async () => {}} as unknown as ChatCore, {since: async () => beginning, itemsIn, readHere: (_, thread) => readHere.get(thread), changed: () => {}})
  const engineHears = () => {
    engine.knows = all.length
    emit({type: 'inbox_changed'})
  }
  /** The list gets everything from the engine, so by then that has counted what the list shows. */
  const wait = () => {
    engine.knows = Math.max(engine.knows, list.to)
    vi.advanceTimersByTime(10_000)
  }

  const act = (command: Command): unknown => {
    switch (command.do) {
      case 'say': return all.push({id: `$${all.length}`, at: all.length + 1, thread: command.thread, kind: command.kind, own: command.own, locked: command.locked, deleted: false, notifies: command.kind === 'answer'})
      case 'engine hears': return engineHears()
      case 'list hears': return list.to = all.length
      case 'draw': {
        if (!list.isOpen) return
        list.wasDrawn = true
        return news.learnLoaded(ROOM, itemsIn())
      }
      case 'wait': return wait()
      case 'settle': return settle()
      case 'read': {
        const last = [...all.filter(({id}) => id === command.thread), ...inThread(command.thread).filter(({locked}) => !locked)].at(-1)!
        receipts.set(command.thread, Math.max(last.at, receipts.get(command.thread) ?? 0))
        if (!command.here) return
        readHere.set(command.thread, {eventId: last.id, at: last.at})
        return news.refresh(ROOM)
      }
      case 'engine keeps': return engine.keeps = command.count
      case 'list starts over': return [list.to, list.from] = [all.length, Math.max(0, all.length - command.count)]
      case 'load older': return list.from = Math.max(0, list.from - command.count)
      case 'close': return list.isOpen = false
      case 'open': return list.isOpen = true
      default: {
        const one = all[2 + command.which]
        if (!one) return
        if (command.do === 'edit') one.kind = 'answer'
        if (command.do === 'delete') one.deleted = true
        if (command.do === 'unlock') one.locked = false
      }
    }
  }
  before.forEach(act)
  if (read !== null) receipts.set(ROOTS[0], [all[0], ...inThread(ROOTS[0]).filter(({locked}) => !locked)].slice(0, read + 1).at(-1)!.at)
  for (const command of [{do: 'list hears'}, {do: 'engine hears'}, {do: 'draw'}, ...commands] as const) await act(command)
  list.to = all.length
  engineHears()
  for (let i = 0; i < 3; i++) {
    await settle()
    wait()
  }
  await settle()
  news.stop()
  return ROOTS.map(thread => ({
    marked: news.of(ROOM, thread).unread,
    answers: inThread(thread).filter(one => isUnread(one) && one.kind === 'answer').length,
    /** Nothing can be missing: the room was on the screen, all of it is loaded and can be read, and the engine has all of the thread. */
    isClear: list.wasDrawn && list.isOpen && list.from === 0 && engine.keeps === Infinity && all.every(({locked, deleted}) => !locked || deleted),
  }))
}

beforeEach(() => void vi.useFakeTimers({toFake: ['setInterval', 'clearInterval']}))
afterEach(() => void vi.useRealTimers())

fuzz('hides no answer behind what a program says in passing, and counts only answers where nothing can be missing', 500, fc.asyncProperty(story, async told => {
  const [threads, asIfAllWereAnswers] = [await play(told, 'notice'), await play(told, 'text')]
  threads.forEach(({marked, answers, isClear}, i) => {
    if (answers && asIfAllWereAnswers[i].marked) expect(marked).toBeGreaterThan(0)
    if (isClear) expect(marked).toBe(answers)
  })
}))
