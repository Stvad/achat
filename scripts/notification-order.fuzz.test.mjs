// @vitest-environment node
// Chrome on Android, where a notification reaches the screen only a while after `showNotification` has answered, and `close` can overtake it. Then
// it stays there without its data, and a tap on it does nothing. Messages, reading and restarts in any order.
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '../src/fuzz.testing.ts'
import {device, GROUP} from './notificationDevice.mjs'

const MINUTE = 60_000
/** Until a message is surely there, however slow the browser is. One that's read before that can stay until achat looks again. */
const APPEARS_MS = 20_000
/** The room itself and one of its threads. */
const PLACES = [{tag: `${GROUP} room`, threadId: null}, {tag: `${GROUP} $t`, threadId: '$t'}]
const place = fc.nat(PLACES.length - 1)
const step = fc.oneof(
  {weight: 5, arbitrary: fc.record({act: fc.constant('message'), place})},
  {weight: 4, arbitrary: fc.record({act: fc.constant('read'), place, but: fc.constantFrom(0, 0, 1)})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('look'), to: fc.constantFrom('visible', 'hidden', 'closed', 'only called visible')})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('dismiss'), place})},
  {weight: 1, arbitrary: fc.constant({act: 'end worker'})},
  {weight: 1, arbitrary: fc.constant({act: 'restart'})},
  {weight: 5, arbitrary: fc.record({act: fc.constant('wait'), ms: fc.constantFrom(1, 20, 130, 1000, 5000, MINUTE)})},
)
const ms = fc.constantFrom(0, 5, 130, 900)

/** A phone, and what's unread on the server. `delays` are how long each step of a notification to the screen takes. */
const phoneWith = (delays, shows, keepsOrder) => {
  let taken = 0
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const slowly = () => pause(delays[taken++ % delays.length])
  const windows = []
  let pages = 0
  const isVisible = () => windows[0]?.visibilityState === 'visible' && !windows[0].pretends
  const phone = device({android: {check: slowly, pass: slowly}, keepsOrder, before: () => (taken % 2 ? undefined : pause(shows[taken % shows.length])), slowly: () => (taken % 3 ? undefined : slowly()), windows})
  /** `isOver` if none may be there, because all of them were read after they had come. `isDue` if one has to be there: null while nobody can say, because achat was opened or closed just when it came. */
  const truth = PLACES.map(() => ({ids: [], read: 0, isDue: false, cameAt: -Infinity, isOver: true}))
  const running = []
  const left = ({ids, read}) => ids.length - read
  /** What an open achat does whenever something changes (src/features/messageNotifications.tsx): both at once. */
  const follow = () => {
    const [room, thread] = truth
    running.push(phone.tell(GROUP, room.ids.slice(-10), left(room), {threads: {$t: {left: left(thread), heard: thread.ids.slice(-10)}}, isSure: isVisible()}))
    running.push(phone.read([{id: GROUP, unread: left(room) + left(thread), unreadInRoom: left(room), unreadReactions: [], threads: left(thread) ? ['$t'] : []}]))
  }
  const message = at => {
    const eventId = `$${at}-${truth[at].ids.length}`
    truth[at].ids.push(eventId)
    Object.assign(truth[at], {isDue: !isVisible(), isOver: false, cameAt: Date.now()})
    running.push(phone.push({threadId: PLACES[at].threadId, eventId, event: {type: 'm.room.message', content: {msgtype: 'm.text', body: `<${eventId}>`}}}))
  }
  const settle = async () => {
    await vi.advanceTimersByTimeAsync(20_000)
    await Promise.all(running.splice(0))
  }
  /** Somebody has achat on the screen, in the background or closed. */
  const look = to => {
    if ((to === 'visible') !== isVisible()) truth.filter(({cameAt}) => Date.now() - cameAt < APPEARS_MS).forEach(one => { one.isDue = null })
    if (to === 'closed') windows.length = 0
    else {
      if (!windows.length) windows.push({id: `page ${++pages}`})
      Object.assign(windows[0], {visibilityState: to === 'hidden' ? to : 'visible', pretends: to === 'only called visible'})
    }
  }
  return {phone, truth, running, left, follow, message, settle, look}
}
const check = ({phone, truth}) => {
  for (const [tag, one] of phone.screen) expect(phone.shown.get(tag), `${tag} has its data, so a tap works`).toBe(one)
  truth.forEach((one, at) => {
    const there = phone.screen.get(PLACES[at].tag)
    if (one.isOver) expect(there, 'nothing stays for what was read').toBeUndefined()
    else if (one.isDue) expect(there?.body ?? '', 'what isn’t read stays').toContain(`<$${at}-`)
  })
}

fuzz('on Android, whatever is on the screen in the end has its data, and nothing stays that was read', 300, fc.asyncProperty(
  fc.array(step, {minLength: 3, maxLength: 25}), fc.array(ms, {minLength: 1, maxLength: 8}), fc.array(fc.constantFrom(0, 0, 0, 300, 2500), {minLength: 1, maxLength: 8}), fc.boolean(), async (steps, delays, shows, keepsOrder) => {
    vi.useFakeTimers()
    try {
      const all = phoneWith(delays, shows, keepsOrder)
      const {phone, truth, left, follow, message, settle, look} = all
      for (const {act, place: at, but, to, ms} of steps) {
        if (act === 'message') message(at)
        else if (act === 'read') {
          truth[at].read = Math.max(truth[at].read, truth[at].ids.length - but)
          if (!left(truth[at])) Object.assign(truth[at], {isDue: false, isOver: truth[at].isOver || Date.now() - truth[at].cameAt > APPEARS_MS})
          follow()
        } else if (act === 'look') {
          look(to)
          if (to !== 'closed') follow()
        } else if (act === 'dismiss') {
          await settle() // only what's on the screen can be swiped away
          phone.dismiss(PLACES[at].tag)
          truth[at].isDue = false
        } else if (act === 'wait') await vi.advanceTimersByTimeAsync(ms)
        else {
          await settle() // what the browser drops with itself is another matter
          if (act === 'restart') {
            look('closed') // all pages go with it
            phone.restartBrowser()
          } else phone.start()
        }
      }
      await settle()
      check(all)
      look('visible')
      follow()
      await settle()
      truth.forEach(one => { one.isOver ||= !left(one) })
      check(all)
    } finally {
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  }))
