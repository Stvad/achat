// @vitest-environment node
// Messages, what's read elsewhere, dismissals and what achat hears of, in any order: what the notifications in public/sw.js say in the
// end, and which of them make a sound. What takes so long that the next doesn't wait for it is in message-notification.test.mjs.
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '../src/fuzz.testing.ts'
import {device, GROUP} from './notificationDevice.mjs'

const MINUTE = 60_000
/** The room itself and one of its threads. */
const PLACES = [{tag: `${GROUP} room`, threadId: null}, {tag: `${GROUP} $t`, threadId: '$t'}]
const place = fc.nat(PLACES.length - 1)
const step = fc.oneof(
  {weight: 5, arbitrary: fc.record({act: fc.constant('message'), place})},
  // The homeserver sends one twice. Not one that was dismissed: nothing on the device knows it any more, so it comes back.
  {weight: 1, arbitrary: fc.record({act: fc.constant('again'), place})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('read'), place, but: fc.nat(3)})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('push')})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('hear')})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('dismiss'), place})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('look')})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('wait'), ms: fc.constantFrom(5, 100, 5000, MINUTE)})},
)

fuzz('notifications say what’s unread in the end, bring nothing back, and make one sound a minute', 400, fc.asyncProperty(
  fc.array(step, {minLength: 4, maxLength: 30}), fc.array(fc.constantFrom(0, 0, 5, 20), {minLength: 1, maxLength: 8}), async (steps, delays) => {
    vi.useFakeTimers()
    try {
      let taken = 0
      const slowly = () => new Promise(resolve => setTimeout(resolve, delays[taken++ % delays.length]))
      /** Each time that one is shown: which, when, and what was there. */
      const starts = []
      const phone = device({slowly, before: async tag => {
        starts.push({tag, at: Date.now(), there: [...phone.shown.keys()]})
        await slowly()
      }})
      /** On the server, by place: all messages, how many of them were read, how many the app has heard of, and how many
       *  went into its notification since that last was there. */
      const truth = PLACES.map(() => ({ids: [], read: 0, heard: [], known: 0, pushed: 0, from: 0, gone: new Set()}))
      const waiting = []
      const running = []
      const settle = async () => {
        await vi.advanceTimersByTimeAsync(20_000)
        await Promise.all(running.splice(0))
      }
      const left = ({ids, read}) => ids.length - read
      const push = (at, eventId) => running.push(phone.push({threadId: PLACES[at].threadId, eventId, event: {type: 'm.room.message', content: {msgtype: 'm.text', body: `<${eventId}>`}}}))
      const deliver = () => {
        const next = waiting.shift()
        if (!next) return
        truth[next.place].pushed++
        push(next.place, next.eventId)
      }
      const hear = async () => {
        // The app takes down what it knew as unread and now is read (`clearReadNotifications`).
        if (truth.some(one => one.known > 0 && !left(one))) await settle()
        truth.forEach((one, at) => {
          if (one.known > 0 && !left(one)) {
            phone.shown.delete(PLACES[at].tag)
            one.from = one.pushed
          }
          one.known = left(one)
          one.heard = one.ids.slice(-1).reduce((all, id) => [...all.filter(other => other !== id), id].slice(-10), one.heard)
        })
        const [room, thread] = truth
        running.push(phone.tell(GROUP, room.heard, left(room), {threads: {$t: {left: left(thread), heard: thread.heard}}}))
      }
      const saysOf = at => phone.shown.get(PLACES[at].tag)?.body.match(/<.*?>/g).map(text => text.slice(1, -1)) ?? []
      /** Also while achat or a push is behind. */
      const look = async () => {
        await settle()
        truth.forEach((one, at) => {
          const says = saysOf(at)
          const pushed = one.ids.slice(one.from, one.pushed)
          expect(says, 'nothing unread is missing').toEqual(expect.arrayContaining(pushed.slice(-6).filter(id => one.ids.indexOf(id) >= one.read)))
          expect(says.filter(id => one.gone.has(id)), 'nothing that was read comes back').toEqual([])
          pushed.filter(id => one.ids.indexOf(id) < one.read && !says.includes(id)).forEach(id => one.gone.add(id))
        })
      }
      for (const {act, place: at, but, ms} of steps) {
        const one = truth[at]
        if (act === 'message') {
          const eventId = `$${at}-${one.ids.length}`
          one.ids.push(eventId)
          waiting.push({place: at, eventId})
        } else if (act === 'again' && one.pushed > one.from) push(at, one.ids[one.pushed - 1])
        else if (act === 'read') one.read = Math.max(one.read, one.ids.length - but)
        else if (act === 'push') deliver()
        else if (act === 'hear') await hear()
        else if (act === 'look') await look()
        else if (act === 'dismiss') {
          await settle()
          phone.shown.delete(PLACES[at].tag)
          one.from = one.pushed
        } else if (act === 'wait') await vi.advanceTimersByTimeAsync(ms)
      }
      while (waiting.length) deliver()
      await settle()
      await hear()
      await settle()

      truth.forEach((one, at) => {
        const {tag, threadId} = PLACES[at]
        const shown = phone.shown.get(tag)
        const since = one.ids.slice(one.from)
        // One that was read before its notification came can stay until somebody looks at achat.
        if (since.length && left(one)) expect(shown, `${tag} is there`).toBeDefined()
        if (!since.length || !left(one) || !shown) return
        const count = Math.min(since.length, left(one))
        const name = threadId ? 'Thread in Dinner' : 'Dinner'
        expect(shown.title).toBe(count > 1 ? `${name} (${count})` : name)
        expect(saysOf(at)).toEqual(since.slice(-Math.min(count, 6)))
      })

      /** Once somebody has dealt with the notification that made it, the next may sound again. */
      let sounded = null
      phone.history.forEach(({silent, data}, i) => {
        const {tag, at, there} = starts[i]
        if (!there.includes(sounded?.tag)) sounded = null
        if (!there.length) expect(silent, 'the only one').toBe(false)
        if (silent) return
        expect(data.isCorrected, 'a correction').toBeUndefined()
        expect(at - (sounded?.at ?? -Infinity), 'since the last sound').toBeGreaterThanOrEqual(MINUTE)
        sounded = {tag, at}
      })
    } finally {
      vi.useRealTimers()
    }
  }))

// Safari leaves the ones before on the screen, with the same tag, and nobody promises in which order it lists them.
fuzz('in Safari each new one says what’s in the ones before', 150, fc.asyncProperty(
  fc.array(fc.record({place, isAgain: fc.nat(4).map(one => !one), ms: fc.constantFrom(0, 5, 100, 5000), setBack: fc.constantFrom(0, 0, 0, 10, 5000, 3_600_000)}), {minLength: 2, maxLength: 12}), fc.infiniteStream(fc.nat()), async (messages, numbers) => {
    vi.useFakeTimers()
    try {
      const listed = all => all.map(one => [numbers.next().value, one]).toSorted(([a], [b]) => a - b).map(([, one]) => one)
      const phone = device({isSafari: true, listed})
      const sent = PLACES.map(() => [])
      for (const {place: at, isAgain, ms, setBack} of messages) {
        const mine = sent[at]
        vi.setSystemTime(Date.now() - setBack)
        if (!isAgain || !mine.length) mine.push(`$${at}-${mine.length}`)
        await phone.push({threadId: PLACES[at].threadId, eventId: mine.at(-1), event: {type: 'm.room.message', content: {msgtype: 'm.text', body: `<${mine.at(-1)}>`}}}, 5)
        const {title, body} = phone.history.at(-1)
        const name = at ? 'Thread in Dinner' : 'Dinner'
        expect(title).toBe(mine.length > 1 ? `${name} (${mine.length})` : name)
        expect(body.match(/<.*?>/g)).toEqual(mine.slice(-6).map(id => `<${id}>`))
        await vi.advanceTimersByTimeAsync(ms)
      }
    } finally {
      vi.useRealTimers()
    }
  }))
