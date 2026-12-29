import fc from 'fast-check'
import {afterEach, beforeEach, expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {ANN, createWorld, ME, ROOM} from './newReactions.testing'

// Reactions come and are taken back, some without anybody telling, while the room is opened, left, and read here and elsewhere, and
// achat starts again.

const step = fc.oneof(
  {weight: 4, arbitrary: fc.record({act: fc.constant('react' as const), about: fc.nat(3), sender: fc.constantFrom(ANN, ANN, ANN, ME), isTold: fc.constantFrom(true, true, false)})},
  fc.record({act: fc.constant('take back' as const), which: fc.nat()}),
  fc.record({act: fc.constantFrom('open' as const, 'leave' as const, 'load' as const, 'read elsewhere' as const, 'read here' as const, 'restart' as const)}),
  fc.record({act: fc.constant('see' as const), about: fc.nat(3)}),
)
interface Known {id: string; about: string; at: number; isTold: boolean; isOpened: boolean; isOver: boolean}

beforeEach(() => void vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date'], now: 500})) // `fuzz` measures its own time
afterEach(() => void vi.useRealTimers())

fuzz('shows what nobody has seen and nothing else, however slow the engine is', 300, fc.asyncProperty(fc.array(step, {maxLength: 30}), fc.boolean(), async (steps, isSlow) => {
  localStorage.clear()
  vi.setSystemTime(500)
  const {world, say, react, redact, open} = createWorld()
  const about = [say(ME), say(ANN), say(ME, {'m.relates_to': {rel_type: 'm.thread', event_id: '$root'}}), say(ME)]
  const isMine = (id: string) => id !== about[1]
  if (isSlow) world.answer = () => new Promise(resolve => { setTimeout(resolve, 10) })
  const settle = () => vi.advanceTimersByTimeAsync(isSlow ? 100 : 0)
  let chat = open()
  let isOpen = false
  let loads = 0
  /** What had been read when the room was first opened since the start. */
  let readBefore: number | null = null
  let readAt = 0
  const all: (Known & {event: ReturnType<typeof react>})[] = []
  const read = () => {
    const last = world.sent.at(-1)!
    world.receipt = last.event_id
    readAt = last.origin_server_ts
  }
  const look = () => {
    readBefore ??= readAt
    chat.follow(loads++) // after a gap, the list starts over
    for (const one of all) if (!one.isTold && one.at > readBefore) Object.assign(one, {isTold: true, isOpened: isOpen})
  }
  for (const one of steps) {
    if (one.act === 'react') {
      const event = react(about[one.about], `${all.length}`, {sender: one.sender})
      if (one.isTold) chat.hear(event)
      if (one.sender === ANN && isMine(about[one.about])) all.push({event, id: event.event_id, about: about[one.about], at: event.origin_server_ts, isTold: one.isTold, isOpened: isOpen, isOver: false})
    } else if (one.act === 'take back') {
      const which = all.filter(({isOver}) => !isOver)[one.which % Math.max(1, all.filter(({isOver}) => !isOver).length)]
      if (!which) continue
      which.isOver = true
      chat.hear(redact(which.event))
    } else if (one.act === 'see') {
      chat.seen(ROOM, about[one.about])
      for (const each of all) if (each.about === about[one.about] && each.isTold) each.isOver = true
    } else if (one.act === 'open') {
      isOpen = true
      chat.lookingAt(ROOM)
      all.forEach(each => { if (each.isTold) each.isOpened = true })
      look()
    } else if (one.act === 'load') {
      if (isOpen) look()
    } else if (one.act === 'leave') {
      isOpen = false
      chat.lookingAt(null)
    } else if (one.act === 'read here') {
      if (isOpen) read()
    } else if (one.act === 'read elsewhere') {
      read()
      chat.list()
      chat.shown()
      for (const each of all) if (each.isTold && !each.isOpened) each.isOver = true
    } else {
      chat.close()
      chat = open()
      ;[isOpen, readBefore, loads] = [false, null, 0]
    }
    await settle()
    const left = all.filter(({isTold, isOver}) => isTold && !isOver)
    expect(chat.keys()).toEqual(left.toReversed().map(({event}) => (event.content['m.relates_to'] as {key: string}).key))
    chat.shown() // asks for the names
    await settle()
    expect(chat.shown().newReaction?.at).toBe(left.findLast(({isOpened}) => !isOpened)?.at)
  }
  chat.close()
}))
