import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {createAccount} from './own.testing'

// One extension by its name, as the person's own and in two chats, on two devices that are used one after the other. Whatever they say where, and in which
// order: a yes leaves one version in each chat, starts nothing where it wasn't on, and ends it nowhere. And a no holds until somebody who knew of it says yes there, or
// did so without knowing of it.

const ROOMS = ['!a:x', '!b:x'] as const
/** Capitals make no difference. */
const SOURCES = ['a', 'b', 'c', 'd'].map(letter => `/** @name ${letter < 'c' ? 'Poll' : 'POLL'} */ // ${letter}`)
interface Said {
  is: 'yes' | 'no'
  roomId: string
  knew: ReadonlySet<Said>
}
const step = fc.record({
  act: fc.constantFrom('put', 'put', 'on', 'off', 'remove', 'remove all', 'rooms', 'back', 'choose', 'add in', 'add in', 'leave', 'yes', 'yes', 'yes', 'no', 'no', 'keep', 'allow', 'allow', 'share', 'update', 'update', 'update', 'new version', 'new version', 'new version', 'gone', 'told', 'go to', 'go to', 'connection'),
  device: fc.nat(1), room: fc.nat(1), source: fc.nat(3), isEverywhere: fc.boolean(),
})
/** Each of the two says something without having heard of the other one, and then they have. */
const apart = fc.tuple(step, step, fc.nat(1)).map(([one, other, first]) => {
  const go = (device: number) => ({...one, act: 'go to' as const, device})
  return [go(first), {...one, act: 'offline' as const}, one, {...other, act: 'online' as const}, go(1 - first), other, go(first), go(1 - first)]
})

fuzz('a yes leaves one version of a name in each chat, and starts and ends nothing else', 150, fc.asyncProperty(fc.array(fc.oneof({arbitrary: step.map(one => [one]), weight: 12}, {arbitrary: apart, weight: 1}), {maxLength: 30}).map(all => all.flat()), fc.boolean(), async (steps, isAlwaysOnline) => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {server, createDevice, settle, close} = createAccount()
  try {
    const devices = [createDevice(), createDevice()]
    /** What they said yes to, on any device. */
    const agreed = new Set<string>()
    /** What came without asking, and where. */
    const came = new Map<string, Set<string>>()
    let nth = 0
    /** What each device has heard of, and the account (the last one): each yes for a chat, and each no after which nothing of it was on there. */
    const heard = [0, 1, 2].map(() => new Set<Said>())
    let inUse = 0
    /** Each yes of which the account may have only a part: one of several changes can wait for its code. */
    const partly = new Set<Said>()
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
    /** The stand-in gives a device the account's list offline, too. */
    const hear = () => {
      heard[2].forEach(said => heard[inUse].add(said))
      if (server.online) heard[inUse].forEach(said => said.is === 'yes' && partly.add(said))
      if (server.online && !page.own.isUntold()) heard[inUse].forEach(said => heard[2].add(said))
    }
    const isOnIn = (roomId: string) => page.own.whole().some(each => page.own.isOn(each) && !each.removed && each.hash !== '' && (each.carried ? each.carried.roomId === roomId : each.rooms?.includes(roomId) ?? true))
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
      const wasOnIn = ROOMS.filter(isOnIn)
      /** Also where its code isn't on this device yet. */
      const wasOn = ROOMS.map(each => own.placesOf('poll').some(({isOn, carried, rooms}) => isOn && (carried ? carried.roomId === each : rooms?.includes(each) ?? true)))
      /** Where it may begin. */
      let may: readonly string[] = []
      let isYes = false
      const say = async (what: () => unknown, where: readonly string[] | null) => {
        if (!server.online) isApart = true
        try { await what() } catch { return }
        may = where ?? ROOMS
        may.forEach(each => heard[inUse].add({is: 'yes', roomId: each, knew: new Set()}))
        isYes = true
      }
      if (act === 'go to') {
        page = await devices[device].open()
        inUse = device
        const asked = page.own.asking()
        if (asked) await page.own.accept(asked, new Set(asked.items.map(({id}) => id))).catch(() => {})
        for (const {carried} of asked?.items ?? []) if (carried) agreed.add(server.inRoom.get(carried.eventId)!) // they were shown it, also what had come by itself
      }
      else if (act === 'offline' || act === 'online') server.online = act === 'online' || isAlwaysOnline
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
        /** Where theirs works and they hadn't decided about the chat's one, the page says that this one comes on there. So that's a yes there, as with “share”. */
        const comesOn = sent.map(each => each.roomId).filter((each, i) => !own.whole().some(({id}) => id === ofRooms.idOf(each, sent[i].extension)) && own.list().some(one => own.isOn(one) && (one.rooms?.includes(each) ?? true)))
        await say(() => (mine ? own.put({...about, rooms: mine.rooms, isOff}, mine.id, mine) : own.putInAll({...about, from: null})), comesOn)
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
      else if (act === 'remove all') own.removeAll('poll')
      else if (act === 'new version') post(room, source)
      else inRoom[room] = null
      if (!server.online && ['off', 'remove', 'remove all', 'leave', 'no', 'keep', 'allow'].includes(act)) isApart = true
      if (['off', 'remove', 'remove all', 'leave', 'no'].includes(act)) wasOnIn.filter(each => !isOnIn(each)).forEach(each => heard[inUse].add({is: 'no', roomId: each, knew: new Set(heard[inUse])}))
      await settle()
      hear()
      if (isYes) {
        const after = running()
        expect(after.map(each => each.length > 1), 'one version after a yes').toEqual([false, false])
        after.forEach((each, i) => { if (each.length && !wasOn[i]) expect(may, 'starts only where they said so').toContain(ROOMS[i]) })
        before.forEach((each, i) => { if (each.length) expect(after[i].length, `goes on in ${ROOMS[i]}`).toBe(1) })
      }
      await enter()
      hear() // a version that came by itself also tells of what was said before
      const now = running()
      if (!isApart) expect(now.map(each => each.length > 1), 'one version, unless two devices decided apart').toEqual([false, false])
      for (const {is, roomId: where, knew} of heard[inUse]) if (is === 'no' && page.runs(where).length) {
        expect([...heard[inUse], ...partly].some(said => said.is === 'yes' && said.roomId === where && !knew.has(said)), `a no in ${where} holds`).toBe(true)
      }
      now.forEach((each, i) => each.forEach(code => expect(agreed.has(code) || came.get(code)?.has(ROOMS[i]), 'runs without a yes').toBe(true)))
    }
  } finally {
    close()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
}))
