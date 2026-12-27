import fc from 'fast-check'
import {afterEach, beforeEach, expect, vi} from 'vitest'
import {EngineError} from '@/engine/engine'
import {fuzz} from '@/fuzz.testing'
import type {Message} from './api'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {createLateReactions} from './lateReactions'

// Reactions come and go, by others and by this person, while the server is asked, fails, answers late or loses its answer, and
// while somebody leaves and comes back.

const [ROOM, ME, MESSAGES] = ['!r:x', '@me:x', ['$a', '$b', '$c']]
interface Reaction {id: string; about: string; key: string; sender: string}

const reaction = fc.record({about: fc.constantFrom(...MESSAGES), key: fc.constantFrom('👍', '🎉'), sender: fc.constantFrom(ME, '@b:x', '@c:x')})
const ms = fc.constantFrom(0, 5, 500, 40_000)
const step = fc.oneof(
  fc.record({act: fc.constant('react' as const), what: reaction}),
  fc.record({act: fc.constant('redact' as const), which: fc.nat()}),
  fc.record({act: fc.constant('takeBack' as const), about: fc.constantFrom(...MESSAGES), key: fc.constantFrom('👍', '🎉'), how: fc.constantFrom('works', 'fails', 'loses its answer'), after: ms}),
  fc.record({act: fc.constant('look' as const)}),
  fc.record({act: fc.constant('leave' as const)}),
  fc.record({act: fc.constant('wait' as const), ms}),
  fc.record({act: fc.constant('server' as const), answersAfter: ms, fails: fc.constantFrom(null, 'unavailable', 'failed', 'rate_limited')}),
)

beforeEach(() => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']}) // `fuzz` measures its own time
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

fuzz('in the end shows what the server has', 300, fc.asyncProperty(fc.array(reaction, {maxLength: 8}), fc.array(step, {maxLength: 25}), async (before, steps) => {
  let count = 0
  let onServer: Reaction[] = []
  /** Those that the engine's list has too: what came while it was open. */
  const known = new Set<Reaction>()
  const add = (what: Omit<Reaction, 'id'>, isNew: boolean) => {
    if (onServer.some(one => one.about === what.about && one.key === what.key && one.sender === what.sender)) return
    const added = {...what, id: `$r${count++}`}
    onServer = [...onServer, added]
    if (isNew) known.add(added)
  }
  before.forEach(what => add(what, false))
  let server: {answersAfter: number; fails: string | null} = {answersAfter: 0, fails: null}
  const wait = (time: number) => new Promise<void>(resolve => { setTimeout(resolve, time) })

  const {engine, emit} = fakeEngine({
    timeline: {roomEventRelations: async ({event_id: about}: {event_id: string}) => {
      const {answersAfter, fails} = server
      const chunk = onServer.filter(one => one.about === about).map(({id, key, sender}) => ({event_id: id, type: 'm.reaction', sender, content: {'m.relates_to': {rel_type: 'm.annotation', event_id: about, key}}}))
      await wait(answersAfter)
      if (fails) throw new EngineError('request', JSON.stringify({code: fails, retry_after_ms: 700}))
      return {chunk, next_batch: null, prev_batch: null}
    }},
    messages: {redactReaction: async ({event_id: about, key, sender}: {event_id: string; key: string; sender: string}) => redactOwn(about, key, sender)},
  })
  const redact = (gone: Reaction | undefined) => {
    if (!gone) return
    onServer = onServer.filter(one => one !== gone)
    known.delete(gone)
    emit({type: 'widget_room_event', event: {type: 'm.room.redaction', room_id: ROOM, redacts: gone.id, content: {}}})
  }
  let own: {how: string; after: number} = {how: 'works', after: 0}
  const redactOwn = async (about: string, key: string, sender: string) => {
    const {how, after} = own
    if (how !== 'fails') redact(onServer.find(one => one.about === about && one.key === key && one.sender === sender))
    await wait(after)
    if (how !== 'works') throw new Error('offline')
  }

  const late = createLateReactions({engine, userId: ME, changed: async () => {}, onDispose: () => {}} as unknown as ChatCore)
  const grouped = (all: readonly Reaction[]) => Object.entries(Object.groupBy(all, ({key}) => key)).map(([key, group]) => ({key, senders: group!.map(({sender}) => sender)}))
  const itemOf = (about: string) => item(about.slice(1), {reactions: grouped([...known].filter(one => one.about === about))})
  const shown = (about: string) => late.shown(itemOf(about)).reactions.flatMap(({key, senders}) => senders.map(sender => `${key} ${sender}`))
  const list = {items: MESSAGES.map(itemOf)}
  let isLooking = false
  const look = () => {
    isLooking = true
    void late.follow(ROOM, list, '$b', () => isLooking)
  }

  for (const now of steps) {
    if (now.act === 'react') add(now.what, true)
    else if (now.act === 'redact') redact(onServer[now.which % (onServer.length || 1)])
    else if (now.act === 'look') look()
    else if (now.act === 'leave') isLooking = false
    else if (now.act === 'server') server = now
    else if (now.act === 'wait') await vi.advanceTimersByTimeAsync(now.ms)
    else {
      own = now
      const reactions = shown(now.about).map(one => ({key: one.split(' ')[0], mine: one.endsWith(ME)}))
      void late.takeBack({roomId: ROOM, eventId: now.about, reactions} as unknown as Message, now.key).catch(() => {})
    }
    for (const about of MESSAGES) expect(new Set(shown(about)).size, 'nobody twice').toBe(shown(about).length)
  }
  server = {answersAfter: 0, fails: null}
  look()
  await vi.advanceTimersByTimeAsync(600_000)
  for (const about of MESSAGES) expect(shown(about).toSorted(), about).toEqual(onServer.filter(one => one.about === about).map(({key, sender}) => `${key} ${sender}`).toSorted())
}))
