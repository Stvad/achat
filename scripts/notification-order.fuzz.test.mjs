// @vitest-environment node
// Chrome on Android, where a notification reaches the screen only a while after `showNotification` has answered, and `close` can overtake it. Then
// it stays there without its data, and a tap on it does nothing. Messages, reading and restarts in any order. And achat, which knows nothing of what's
// new right after it has started, and hears of one message after the other.
// And Chromium on computers, which forgets a notification that anybody lists while it's on its way to the screen.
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
  {weight: 3, arbitrary: fc.record({act: fc.constant('look'), to: fc.constantFrom('visible', 'visible', 'visible', 'hidden', 'closed', 'only called visible', 'left alone'), open: fc.subarray([0, 1])})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('start achat'), lacks: fc.constantFrom(1, 2, 50)})},
  {weight: 2, arbitrary: fc.constant({act: 'hear'})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('dismiss'), place})},
  {weight: 1, arbitrary: fc.constant({act: 'end worker'})},
  {weight: 1, arbitrary: fc.constant({act: 'restart'})},
  {weight: 5, arbitrary: fc.record({act: fc.constant('wait'), ms: fc.constantFrom(1, 20, 130, 1000, 5000, MINUTE)})},
)
/** How long each step takes, and what comes before one is noted, such as its pictures. On a computer that's milliseconds. With steps as slow as on a phone, a turn
 *  in the service worker would be over before one was shown again, and what comes next wouldn't wait. */
const TAKES = {
  'on Android': {step: fc.constantFrom(0, 5, 130, 900), before: fc.constantFrom(0, 0, 0, 300, 2500)},
  'on a computer': {step: fc.constantFrom(0, 5, 130), before: fc.constantFrom(0, 0, 0, 300)},
}

/** A phone or a computer, and what's unread on the server. `delays` are how long each step of a notification to the screen takes. */
const phoneWith = (delays, shows, keepsOrder, isComputer) => {
  let taken = 0
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const slowly = () => pause(delays[taken++ % delays.length])
  const windows = []
  let pages = 0
  const isVisible = () => windows[0]?.visibilityState === 'visible' && !windows[0].pretends && !windows[0].isLeft
  const isOpenAt = at => isVisible() && windows[0].open.some(({threadId}) => threadId === PLACES[at].threadId)
  const phone = device({...(isComputer ? {computer: {display: slowly}} : {android: {check: slowly, pass: slowly}}), keepsOrder, before: () => (taken % 2 ? undefined : pause(shows[taken % shows.length])), slowly: () => (taken % 3 ? undefined : slowly()), windows})
  /** `isOver` if none may be there, because all of them were read after they had come. `isDue` if one has to be there: null while nobody can say, because achat was opened or closed just when it came. `isQuiet` if the last one
   *  came into what was open all along, with none still on its way from before: then none is there. */
  const truth = PLACES.map(() => ({ids: [], read: 0, isDue: false, cameAt: -Infinity, isOver: true, isQuiet: false}))
  const running = []
  const left = ({ids, read}) => ids.length - read
  /** How many of the last messages in each place achat doesn't know of. */
  let lacking = 0
  /** What an open achat does whenever something changes, and in between if it was told to look again (src/features/messageNotifications.tsx): both at once. */
  const follow = () => {
    const [room, thread] = truth.map(({ids, read}) => {
      const known = ids.slice(0, Math.max(0, ids.length - lacking))
      return {ids: known, read: Math.min(read, known.length)}
    })
    // The server says how far somebody has read, also if achat doesn't know the messages.
    const areRead = async ({threadId, eventIds}) => {
      const {ids, read} = truth[PLACES.findIndex(one => one.threadId === threadId)]
      return eventIds.slice(-5).every(id => ids.indexOf(id) < read) // as src/chat/provenRead.ts
    }
    running.push(phone.tell(GROUP, room.ids.slice(-10), left(room), {threads: {$t: {left: left(thread), heard: thread.ids.slice(-10)}}, isSure: isVisible()}))
    running.push(phone.read([{id: GROUP, unread: left(room) + left(thread), unreadInRoom: left(room), unreadReactions: [], threads: left(thread) ? ['$t'] : []}], undefined, areRead))
  }
  const message = at => {
    const eventId = `$${at}-${truth[at].ids.length}`
    truth[at].ids.push(eventId)
    Object.assign(truth[at], {isDue: !isOpenAt(at), isQuiet: isOpenAt(at) && (truth[at].isQuiet || Date.now() - truth[at].cameAt > APPEARS_MS), isOver: false, cameAt: Date.now()})
    running.push(phone.push({threadId: PLACES[at].threadId, eventId, event: {type: 'm.room.message', content: {msgtype: 'm.text', body: `<${eventId}>`}}}))
  }
  const settle = async () => {
    await vi.advanceTimersByTimeAsync(20_000)
    await Promise.all(running.splice(0))
  }
  /** Somebody has achat on the screen, with these places open, in the background or closed. */
  const look = (to, open = [0, 1]) => {
    const before = PLACES.map((_, at) => isOpenAt(at))
    if (to === 'closed') windows.length = 0
    else {
      if (!windows.length) windows.push({id: `page ${++pages}`})
      Object.assign(windows[0], {visibilityState: to === 'hidden' ? to : 'visible', pretends: to === 'only called visible', isLeft: to === 'left alone', open: open.map(at => ({roomId: GROUP, threadId: PLACES[at].threadId}))})
    }
    truth.forEach((one, at) => { if (before[at] !== isOpenAt(at) && Date.now() - one.cameAt < APPEARS_MS) Object.assign(one, {isDue: null, isQuiet: false}) })
  }
  return {phone, truth, running, left, follow, message, settle, look, isOpen: () => windows.length > 0, lack: many => { lacking = many }}
}
const check = ({phone, truth}) => {
  for (const [tag, one] of phone.screen) expect(phone.shown.get(tag), `${tag} has its data, so a tap works`).toBe(one)
  truth.forEach((one, at) => {
    const there = phone.screen.get(PLACES[at].tag)
    if (one.isOver) expect(there, 'nothing stays for what was read').toBeUndefined()
    else if (one.isQuiet) expect(there, 'nothing is there for what’s open').toBeUndefined()
    else if (one.isDue) expect(there?.body ?? '', 'what isn’t read stays').toContain(`<$${at}-`)
  })
}

for (const [where, takes] of Object.entries(TAKES)) fuzz(`${where}, whatever is on the screen in the end has its data, and nothing stays that was read`, 300, fc.asyncProperty(
  fc.array(step, {minLength: 3, maxLength: 25}), fc.array(takes.step, {minLength: 1, maxLength: 8}), fc.array(takes.before, {minLength: 1, maxLength: 8}), fc.boolean(), async (steps, delays, shows, keepsOrder) => {
    vi.useFakeTimers()
    try {
      const all = phoneWith(delays, shows, keepsOrder, where === 'on a computer')
      const {phone, truth, left, follow, message, settle, look, isOpen, lack} = all
      for (const {act, place: at, but, to, open, ms, lacks} of steps) {
        if (act === 'message') message(at)
        else if (act === 'read') {
          truth[at].read = Math.max(truth[at].read, truth[at].ids.length - but)
          if (!left(truth[at])) Object.assign(truth[at], {isDue: false, isOver: truth[at].isOver || Date.now() - truth[at].cameAt > APPEARS_MS})
          follow()
        } else if (act === 'look') {
          look(to, open)
          if (to !== 'closed') follow()
        } else if (act === 'start achat' || act === 'hear') {
          lack(lacks ?? 0)
          if (isOpen()) follow()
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
