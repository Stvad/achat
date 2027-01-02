import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {createAccount} from './own.testing'

// One extension by its name, as the person's own and in two chats, on two devices that are used one after the other. Whatever they say where, and in which
// order: a yes leaves one version in each chat, starts nothing where it wasn't on, and ends it nowhere.

const ROOMS = ['!a:x', '!b:x'] as const
/** Capitals make no difference. */
const SOURCES = ['a', 'b', 'c', 'd'].map(letter => `/** @name ${letter < 'c' ? 'Poll' : 'POLL'} */ // ${letter}`)
const step = fc.record({
  act: fc.constantFrom('put', 'put', 'on', 'off', 'remove', 'rooms', 'back', 'choose', 'add in', 'add in', 'leave', 'yes', 'yes', 'yes', 'no', 'keep', 'allow', 'allow', 'share', 'update', 'update', 'update', 'new version', 'new version', 'new version', 'gone', 'told', 'go to', 'go to', 'connection'),
  device: fc.nat(1), room: fc.nat(1), source: fc.nat(3), isEverywhere: fc.boolean(),
})

fuzz('a yes leaves one version of a name in each chat, and starts and ends nothing else', 150, fc.asyncProperty(fc.array(step, {maxLength: 30}), fc.boolean(), async (steps, isAlwaysOnline) => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {server, createDevice, settle, close} = createAccount()
  try {
    const devices = [createDevice(), createDevice()]
    /** What they said yes to, on any device. */
    const agreed = new Set<string>()
    /** What came without asking, and where. */
    const came = new Map<string, Set<string>>()
    let nth = 0
    const inRoom = ROOMS.map(() => null as {id: string; eventId: string; addedBy: string} | null)
    const post = (at: number, source: string) => {
      const [before, eventId] = [inRoom[at], `$${++nth}`]
      server.inRoom.set(eventId, source)
      if (before) server.about.set(eventId, {after: `version ${before.eventId}`, afterId: before.eventId})
      const sent = {id: before?.id ?? `poll${nth}`, eventId, addedBy: '@bob:x'}
      inRoom[at] = sent
      return sent
    }
    let page = await devices[0].open()
    const enter = async () => {
      ROOMS.forEach((roomId, i) => {
        const has = inRoom[i]
        server.carried.set(roomId, has ? [has] : [])
        page.extensions.follow(roomId, has ? [has] : [])
      })
      await settle()
      for (const {carried, came: news = []} of page.own.whole()) for (const {eventId} of news) {
        const source = server.inRoom.get(eventId)
        if (source) came.set(source, (came.get(source) ?? new Set()).add(carried!.roomId))
      }
    }
    const running = () => ROOMS.map(roomId => page.runs(roomId))
    /** Whether a device may have missed something that was said on the other one. */
    let isApart = false
    for (const {act, device, room, source: n, isEverywhere} of steps) {
      const {own, own: {ofRooms}} = page
      const [roomId, source, there] = [ROOMS[room], SOURCES[n], inRoom[room]]
      const mine = own.list().at(isEverywhere ? 0 : -1)
      const before = running()
      /** Also where its code isn't on this device yet. */
      const wasOn = ROOMS.map(each => own.placesOf('poll').some(({isOn, carried, rooms}) => isOn && (carried ? carried.roomId === each : rooms?.includes(each) ?? true)))
      /** Where it may begin. */
      let may: readonly string[] = []
      let isYes = false
      const say = async (what: () => unknown, where: readonly string[] | null) => {
        if (!server.online) isApart = true
        try { await what() } catch { return }
        may = where ?? ROOMS
        isYes = true
      }
      if (act === 'go to') {
        page = await devices[device].open()
        const asked = page.own.asking()
        if (asked) await page.own.accept(asked, new Set(asked.items.map(({id}) => id))).catch(() => {})
        for (const {carried} of asked?.items ?? []) if (carried) agreed.add(server.inRoom.get(carried.eventId)!) // they were shown it, also what had come by itself
      }
      else if (act === 'connection') { if (!isAlwaysOnline) server.online = !server.online }
      else if (act === 'put') {
        agreed.add(source)
        const rooms = mine ? mine.rooms : isEverywhere ? null : [roomId]
        await say(() => own.put({name: source.includes('POLL') ? 'POLL' : 'Poll', source, rooms}, mine?.id), rooms)
      } else if (act === 'on') { if (mine) await say(() => own.turnOn(mine, mine.hash), mine.rooms) }
      else if (act === 'rooms') { if (mine && own.isOn(mine)) await say(() => own.setRooms(mine.id, null), null) }
      else if (act === 'back') {
        const previous = mine && own.previous(mine.id)
        if (previous && !previous.wasOff) await say(() => own.goBack(mine.id), mine.rooms)
      } else if (act === 'choose') {
        const all = own.versionsOf('poll')
        const one = all[n % (all.length || 1)]
        if (one) await say(() => own.agree(one.id, one.hash), [])
      } else if (act === 'add in') {
        const all = own.versionsOf('poll')
        const one = all[n % (all.length || 1)]
        const shown = one && await own.code(one.hash)
        if (shown) await say(() => own.addIn(roomId, one, shown), [roomId])
      } else if (act === 'leave') {
        own.leave(roomId, 'poll')
        const isEverywhere = own.list().some(each => own.isOn(each) && !each.rooms)
        if (!isEverywhere) expect(own.list().filter(each => own.isOn(each) && each.rooms?.includes(roomId)), 'none of theirs there').toEqual([])
      } else if (act === 'yes') {
        if (!there) continue
        const shown = server.inRoom.get(there.eventId)!
        agreed.add(shown)
        await say(() => ofRooms.turnOn(roomId, there, shown, {version: `version ${there.eventId}`, isNext: true}), [roomId])
      } else if (act === 'share') {
        const shared = mine && await own.code(mine.hash)
        if (!shared || !own.isOn(mine)) continue
        const sent = post(room, shared)
        server.carried.set(roomId, [sent])
        await say(() => ofRooms.turnOn(roomId, sent, shared, {version: `version ${sent.eventId}`, isNext: true}), [roomId])
      } else if (act === 'update') {
        // Sent to one chat or both, as long as they have one. The page hears of it only afterwards.
        const sent = ROOMS.flatMap((each, at) => ((at === room || isEverywhere) && inRoom[at] ? [{roomId: each, extension: post(at, source)}] : [])).map(each => ({...each, version: `version ${each.extension.eventId}`}))
        sent.forEach(({roomId, extension}) => server.carried.set(roomId, [extension]))
        agreed.add(source)
        const about = {name: source.includes('POLL') ? 'POLL' : 'Poll', source, posted: sent}
        const isOff = !!mine && !own.isOn(mine)
        await say(() => (mine ? own.put({...about, rooms: mine.rooms, isOff}, mine.id, mine) : own.putInAll({...about, from: null})), [])
      } else if (act === 'allow') {
        const shown = there && server.inRoom.get(there.eventId)
        if (shown) await ofRooms.taking.allow(roomId, there, {source: shown, version: `version ${there.eventId}`, people: ['@bob:x']}).catch(() => {})
      } else if (act === 'keep') {
        try { if (there) ofRooms.keep(roomId, there) } catch { continue }
      } else if (act === 'no') { if (there) ofRooms.turnOff(roomId, there) }
      else if (act === 'told') ofRooms.taking.news().forEach(each => {
        each.came.forEach(({eventId}) => agreed.add(server.inRoom.get(eventId)!)) // shown, too, and that's what counts for having it elsewhere
        ofRooms.taking.told(each.roomId, each, each.came)
      })
      else if (act === 'off') { if (mine) own.turnOff(mine.id) }
      else if (act === 'remove') { if (mine) own.remove(mine.id) }
      else if (act === 'new version') post(room, source)
      else inRoom[room] = null
      if (!server.online && ['off', 'remove', 'leave', 'no', 'keep', 'allow'].includes(act)) isApart = true
      await settle()
      if (isYes) {
        const after = running()
        expect(after.map(each => each.length > 1), 'one version after a yes').toEqual([false, false])
        after.forEach((each, i) => { if (each.length && !wasOn[i]) expect(may, 'starts only where they said so').toContain(ROOMS[i]) })
        before.forEach((each, i) => { if (each.length) expect(after[i].length, `goes on in ${ROOMS[i]}`).toBe(1) })
      }
      await enter()
      const now = running()
      if (!isApart) expect(now.map(each => each.length > 1), 'one version, unless two devices decided apart').toEqual([false, false])
      now.forEach((each, i) => each.forEach(code => expect(agreed.has(code) || came.get(code)?.has(ROOMS[i]), 'runs without a yes').toBe(true)))
    }
  } finally {
    close()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
}))
