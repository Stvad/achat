import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {hashOf} from '@/chat/hash'
import {fuzz} from '@/fuzz.testing'
import {isOn} from './merge'
import {createAccount, createRecord} from './own.testing'

// One person with three devices, using one after the other, with and without a connection, and a server that now and then
// brings back an older list. A device runs only what was agreed to there. In the end no decision is lost.

const step = fc.record({
  act: fc.constantFrom('go to', 'go to', 'put', 'put', 'on', 'off', 'off', 'remove', 'rooms', 'agree', 'connection', 'lost answer', 'lost answer', 'old list', 'wait', 'enter', 'enter', 'yes', 'yes', 'no', 'no', 'new version', 'new version', 'take', 'take', 'ask again', 'told', 'keep', 'keep'),
  device: fc.nat(2), id: fc.constantFrom('one', 'two'), source: fc.constantFrom('a', 'b', 'c'), which: fc.nat(20),
})

const ROOM = '!a:x'
/** Of the extension that the room carries. */
const VERSIONS = [['$1', '/** @name v1 */'], ['$2', '/** @name v2 */'], ['$3', '/** @name v3 */']] as const
const SOURCES = new Map<string, string>(VERSIONS)

fuzz('no decision is lost, and nothing runs that wasn’t agreed to on that device', 60, fc.asyncProperty(fc.array(step, {maxLength: 25}), async steps => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {server, createDevice, tell, settle, close} = createAccount()
  VERSIONS.forEach(([eventId, source], i) => {
    server.inRoom.set(eventId, source)
    if (i > 0) server.about.set(eventId, {after: `version ${VERSIONS[i - 1][0]}`, afterId: VERSIONS[i - 1][0]})
  })
  try {
    const devices = [0, 1, 2].map(() => ({...createDevice(), agreed: false, own: new Set<string>(), refused: null as Set<string> | null}))
    const record = createRecord()
    /** The code of the room's extension that was agreed to, on any device. */
    const agreed = new Set<string>()
    /** The room's code that somebody looked at, on any device. */
    const seen = new Set<string>()
    const seeAll = () => page.own.whole().forEach(({carried: about}) => { if (about) seen.add(SOURCES.get(about.eventId)!) })
    let newest = 0
    /** Whether anybody ever said that new versions needn't ask, and whether that was the last word. */
    let [wasTaking, isTaking] = [false, false]
    /** Which device a list is from, by its id. That one follows it without being asked. */
    const makers = new Map<string, (typeof devices)[number]>()
    const carried = () => ({id: 'poll', eventId: VERSIONS[newest][0], addedBy: '@bob:x'})
    const enter = async () => {
      page.extensions.follow(ROOM, [carried()])
      await settle()
      noteCome()
    }
    /** Code that came without asking, for the record. On another device it runs only if somebody still wants that, or has looked. */
    const noteCome = () => {
      const there = page.own.whole().find(each => each.id === `${ROOM} poll`)
      const source = SOURCES.get(there?.carried?.eventId ?? '')
      if (!source || !there?.came?.some(({hash, told}) => !told && hash === there.hash) || agreed.has(source)) return
      expect(wasTaking, 'came without anybody wanting that').toBe(true)
      agreed.add(source)
      now.own.add(source)
      record.say(now, there.id, {hash: there.hash})
    }
    let [now, page] = [devices[0], await devices[0].open()]
    const open = async (device: typeof now) => { [now, page] = [device, await device.open()] }
    const hashHere = (id: string) => page.own.whole().find(each => each.id === id)?.hash
    const agree = async () => {
      const asked = page.own.asking()
      if (asked) await page.own.accept(asked, new Set(asked.items.map(({id}) => id)))
      if (asked) seeAll()
      now.agreed = true
      await settle()
    }
    /** At what came in an older list and waits for that. */
    const look = async () => {
      seeAll()
      for (const extension of page.own.whole()) {
        const {carried, id} = extension
        if ((carried ? page.extensions.state(ROOM, {...carried, addedBy: '@bob:x'}) : page.own.state(id)).kind !== 'new') continue
        if (!carried) page.own.turnOn(extension, extension.hash)
        else await page.extensions.turnOn(ROOM, {...carried, addedBy: '@bob:x'}, SOURCES.get(carried.eventId)!)
      }
      await settle()
    }
    for (const {act, device, id, source, which} of steps) {
      const {own} = page
      const isThere = own.list().some(each => each.id === id)
      if (act === 'go to') await open(devices[device])
      else if (act === 'connection') server.online = !server.online
      else if (act === 'lost answer') server.losesAnswer = true
      else if (act === 'old list') {
        server.shows = server.lists[which % server.lists.length]
        await tell()
      } else if (act === 'agree') await agree()
      else if (act === 'enter') await enter()
      else if (act === 'new version') newest = Math.min(newest + 1, VERSIONS.length - 1)
      else if (act === 'take') {
        const {taking} = page.own.ofRooms
        const [eventId, shown] = VERSIONS[newest]
        await taking.allow(ROOM, carried(), {source: shown, version: `version ${eventId}`, people: ['@bob:x']}).then(() => {
          ;[wasTaking, isTaking] = [true, true]
          for (const each of devices) each.refused = null
        }, () => {})
      } else if (act === 'told') {
        const {taking} = page.own.ofRooms
        const told = taking.news().filter(({isWaiting}) => !isWaiting)
        told.forEach(each => taking.told(ROOM, each, each.came))
        if (told.length) seeAll()
      } else if (act === 'ask again') {
        if (page.own.ofRooms.taking.people(ROOM, carried())) isTaking = false
        page.own.ofRooms.taking.stop(ROOM, carried())
        if (hashHere(`${ROOM} poll`)) now.refused = new Set(now.ran)
      } else if (act === 'keep') {
        try {
          page.own.ofRooms.keep(ROOM, carried())
        } catch {
          continue
        }
        isTaking = false
        now.refused = new Set(now.ran)
        // What they keep and the code are changed together, and of two such changes at once only one stays.
        record.say(now, `${ROOM} poll`, {hash: hashHere(`${ROOM} poll`)})
        await settle()
        const state = page.extensions.state(ROOM, carried())
        expect(state.kind, 'asks no more').toBe('kept')
        const isHere = !('theirs' in state && state.theirs.kind === 'missing') // without a connection, its code may not have come yet
        if (isHere) expect(page.runs(ROOM), 'theirs goes on').toContain(SOURCES.get(page.own.ofRooms.on()[0].eventId))
      } else if (act === 'yes' || act === 'no') {
        const [[, source], about] = [VERSIONS[newest], `${ROOM} poll`]
        const before = hashHere(about)
        if (act === 'no' && page.own.ofRooms.taking.people(ROOM, carried())) isTaking = false
        if (act === 'yes') {
          now.own.add(source)
          agreed.add(source)
          seen.add(source)
          await page.extensions.turnOn(ROOM, carried(), source, {version: `version ${VERSIONS[newest][0]}`, isNext: true})
        } else page.extensions.turnOff(ROOM, carried())
        const hash = hashHere(about)
        record.say(now, about, act === 'yes' || !hash || hash !== before ? {isOn: act === 'yes', hash} : {isOn: false})
      }
      else if (act === 'put') {
        now.own.add(source)
        await own.put({name: source, source, rooms: null}, id)
        record.say(now, id, {isOn: true, hash: await hashOf(source)})
      } else if (act !== 'wait' && isThere) {
        if (act === 'on') {
          const shown = own.list().find(each => each.id === id)!
          own.turnOn(shown, shown.hash)
        }
        else if (act === 'off') own.turnOff(id)
        else if (act === 'remove') own.remove(id)
        else own.setRooms(id, ['!a:x'])
        // Where it counts is changed together with the code, and of two such changes at once only one stays.
        record.say(now, id, act === 'rooms' ? {hash: hashHere(id)} : {isOn: act === 'on', ...(act === 'remove' && {hash: ''})})
      }
      if (act === 'wait') await settle()
      noteCome()
      expect([...now.ran].filter(ran => ran.startsWith('/**') && !agreed.has(ran)), 'agreed to nowhere').toEqual([])
      if (now.refused) expect([...now.ran].filter(ran => ran.startsWith('/**') && !seen.has(ran) && !now.refused!.has(ran)), 'came though they had said here that it has to ask').toEqual([])
      for (const list of server.lists) if (list && !makers.has(list.id)) makers.set(list.id, now)
      const {follows} = JSON.parse(now.stored.get('achat.extension own @me:x') ?? '{"follows": null}') as {follows: {id: string} | null}
      if (now.agreed) continue
      expect(makers.get(page.own.asking()?.id ?? ''), 'asks about the list that it made itself').not.toBe(now)
      if (follows) expect(makers.get(follows.id), 'follows a list that nobody agreed to here').toBe(now)
      else expect([...now.ran].filter(ran => !now.own.has(ran)), 'not agreed to here').toEqual([])
    }
    server.online = true
    server.losesAnswer = false
    server.shows = undefined
    for (let round = 0; round < 2; round++) {
      for (const device of devices) {
        await open(device)
        await agree()
        await look()
        await enter()
      }
    }
    const {length} = server.lists
    for (const device of devices) await open(device)
    expect(server.lists.length, 'quiet at last').toBe(length)
    const known = () => page.own.whole().filter(({hash}) => hash).map(({id, hash, rooms, offs, kept}) => JSON.stringify([id, hash, rooms, isOn({offs}), kept])).sort()
    const everywhere = known()
    for (const device of devices) {
      await open(device)
      await enter()
      expect(known(), 'the same on every device').toEqual(everywhere)
      if (!isTaking) expect(page.own.ofRooms.taking.people(ROOM, carried()), 'has to ask, as was said last').toBeNull()
      const here = page.own.whole()
      for (const id of record.ids()) {
        const one = here.find(each => each.id === id)
        record.judge(id, one ? {isOn: isOn(one), hash: one.hash} : {isOn: false, hash: ''}) // it has nothing to agree to
      }
      const running = here.filter(one => isOn(one) && one.hash).map(({name, carried: about}) => (about ? SOURCES.get(about.eventId)! : name)) // whichever version the room has
      expect(page.runs(ROOM)).toEqual([...new Set(running)].sort())
    }
  } finally {
    close()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
}))

/** Some have a file of their own, and where that is counts as a change, too. */
const COMING = Array.from({length: 8}, (_, i) => [`$${i + 1}`, `/** @name v${i + 1} */${i % 3 === 1 ? ` // ${'x'.repeat(50_000)}` : ''}`] as const)
const coming = fc.record({act: fc.constantFrom('go to', 'go to', 'connection', 'lost answer', 'new version', 'new version', 'enter', 'enter', 'enter', 'keep', 'keep', 'told'), device: fc.nat(2)})

fuzz('a version that somebody said no to on any device runs on none only because it came to one by itself', 40, fc.asyncProperty(fc.array(coming, {maxLength: 30}), async steps => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {server, createDevice, settle, close} = createAccount()
  COMING.forEach(([eventId, source], i) => {
    server.inRoom.set(eventId, source)
    if (i > 0) server.about.set(eventId, {after: `version ${COMING[i - 1][0]}`, afterId: COMING[i - 1][0]})
  })
  const sourceOf = (eventId: string) => COMING.find(([id]) => id === eventId)![1]
  try {
    /** `refused`: what somebody said no to there before it had ever run there. */
    const devices = [0, 1, 2].map(() => ({...createDevice(), refused: new Set<string>()}))
    /** What somebody said no to on any device, and what they kept instead. That can have come by itself, too. */
    const [refused, wanted] = [new Set<string>(), new Set<string>()]
    let newest = 0
    const carried = () => ({id: 'poll', eventId: COMING[newest][0], addedBy: '@bob:x'})
    let [now, page] = [devices[0], await devices[0].open()]
    const open = async (device: typeof now) => { [now, page] = [device, await device.open()] }
    const enter = async () => {
      page.extensions.follow(ROOM, [carried()])
      await settle()
    }
    await enter()
    await page.extensions.turnOn(ROOM, carried(), COMING[0][1], {version: 'version $1'})
    await page.own.ofRooms.taking.allow(ROOM, carried(), {source: COMING[0][1], version: 'version $1', people: ['@bob:x']})
    await settle()
    for (const device of devices.slice(1)) {
      await open(device)
      await page.own.accept(page.own.asking()!, new Set([`${ROOM} poll`]))
      await enter()
    }
    for (const {act, device} of steps) {
      const {ofRooms, ofRooms: {taking}} = page.own
      if (act === 'go to') await open(devices[device])
      else if (act === 'connection') server.online = !server.online
      else if (act === 'lost answer') server.losesAnswer = true
      else if (act === 'new version') newest = Math.min(newest + 1, COMING.length - 1)
      else if (act === 'enter') await enter()
      else if (act === 'told') taking.news().forEach(each => taking.told(ROOM, each, each.came))
      else {
        try { ofRooms.keep(ROOM, carried()) } catch { continue } // there's nothing to say no to
        const no = sourceOf(carried().eventId)
        refused.add(no)
        wanted.add(sourceOf(ofRooms.on()[0].eventId))
        if (!now.ran.has(no)) now.refused.add(no)
      }
      await settle()
      expect([...now.refused].filter(no => now.ran.has(no) && !wanted.has(no)), 'came where they had said no').toEqual([])
    }
    server.online = true
    server.losesAnswer = false
    for (const device of [...devices, ...devices]) {
      await open(device)
      await enter()
      const {taking} = page.own.ofRooms
      taking.news().filter(({isWaiting}) => !isWaiting).forEach(each => taking.told(ROOM, each, each.came)) // until somebody has looked, what came and was kept waits elsewhere
      await settle()
    }
    const running = page.runs(ROOM)
    expect([running.length, running.filter(each => refused.has(each) && !wanted.has(each))]).toEqual([1, []])
    for (const device of devices) {
      await open(device)
      await enter()
      expect(page.runs(ROOM), 'the same on every device').toEqual(running)
      expect([...now.refused].filter(no => now.ran.has(no) && !wanted.has(no)), 'came where they had said no').toEqual([])
    }
  } finally {
    close()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
}))
