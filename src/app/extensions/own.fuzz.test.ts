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
        if (!['new', 'waiting'].includes((carried ? page.extensions.state(ROOM, {...carried, addedBy: '@bob:x'}) : page.own.state(id)).kind)) continue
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
        // That's changed together with the code, and of two such changes at once only one stays.
        if (hashHere(`${ROOM} poll`)) {
          now.refused = new Set(now.ran)
          record.say(now, `${ROOM} poll`, {hash: hashHere(`${ROOM} poll`)})
        }
      } else if (act === 'keep') {
        try {
          page.own.ofRooms.keep(ROOM, carried())
        } catch {
          continue
        }
        isTaking = false
        now.refused = new Set(now.ran)
        // The same.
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
const coming = fc.record({
  act: fc.constantFrom('go to', 'go to', 'connection', 'lost answer', 'new version', 'new version', 'enter', 'enter', 'enter', 'keep', 'keep', 'told', 'yes', 'yes', 'off', 'off', 'look'), device: fc.nat(2),
})

/** Something that the person said by hand on a device: yes to one code, no to some, or both. `knew` is what had been said before, as far as that device had heard. */
interface Said {
  yes?: string
  no: readonly string[]
  isOff: boolean
  knew: ReadonlySet<Said>
}

fuzz('what somebody said no to on any device runs on none only because it came to one by itself, or by what another said without knowing', 60, fc.asyncProperty(fc.array(coming, {maxLength: 30}), async steps => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {server, createDevice, tell, settle, close} = createAccount()
  COMING.forEach(([eventId, source], i) => {
    server.inRoom.set(eventId, source)
    if (i > 0) server.about.set(eventId, {after: `version ${COMING[i - 1][0]}`, afterId: COMING[i - 1][0]})
  })
  const sourceOf = (eventId: string) => COMING.find(([id]) => id === eventId)![1]
  try {
    /** `refused`: what somebody said no to there before it had ever run there. */
    const devices = [0, 1, 2].map(() => ({...createDevice(), refused: new Set<string>(), knows: new Set<Said>()}))
    /** What somebody wanted or has looked at on any device. That can have come by itself, too. */
    const wanted = new Set<string>()
    const all: Said[] = []
    const inAccount = new Set<Said>()
    let newest = 0
    const carried = () => ({id: 'poll', eventId: COMING[newest][0], addedBy: '@bob:x'})
    let [now, page] = [devices[0], await devices[0].open()]
    const open = async (device: typeof now) => { [now, page] = [device, await device.open()] }
    const enter = async () => {
      page.extensions.follow(ROOM, [carried()])
      await settle()
    }
    const decision = () => page.own.whole().find(each => each.id === `${ROOM} poll`)!
    /** What they have on, or would. */
    const has = () => (decision().hash ? [sourceOf(decision().carried!.eventId)] : [])
    const say = (said: Pick<Said, 'yes' | 'no' | 'isOff'>) => {
      const one = {...said, knew: new Set(now.knows)}
      all.push(one)
      now.knows.add(one)
      if (said.yes !== undefined) wanted.add(said.yes)
      for (const no of said.no) if (!now.ran.has(no)) now.refused.add(no)
    }
    /** What came by itself or was kept elsewhere may wait here for that. */
    const look = async () => {
      const {eventId} = decision().carried!
      const state = page.extensions.state(ROOM, {...carried(), eventId})
      if (state.kind !== 'waiting') return
      const {kept} = decision()
      await page.extensions.turnOn(ROOM, {...carried(), eventId}, sourceOf(eventId))
      expect(decision().kept, 'a yes to theirs is none to the one that the conversation has').toBe(kept)
      say({yes: sourceOf(eventId), no: [], isOff: false})
    }
    /** One that's opened without a connection knows what the one before had heard, so that's always all that the account has. */
    const meet = async () => {
      await settle()
      if (server.online) await tell()
      inAccount.forEach(one => now.knows.add(one))
      if (server.online && !page.own.isUntold()) now.knows.forEach(one => inAccount.add(one))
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
      const shown = ofRooms.opened().get(ROOM)?.[0]
      const kind = shown && page.extensions.state(ROOM, shown).kind
      if (act === 'go to') await open(devices[device])
      else if (act === 'connection') server.online = !server.online
      else if (act === 'lost answer') server.losesAnswer = true
      else if (act === 'new version') newest = Math.min(newest + 1, COMING.length - 1)
      else if (act === 'enter') await enter()
      else if (act === 'look') await look()
      else if (act === 'told') {
        for (const each of taking.news()) {
          if (each.isWaiting) continue
          if (each.isUntold) wanted.add(sourceOf(each.eventId))
          taking.told(ROOM, each, each.came)
        }
      } else if (!shown || !kind) continue
      else if (act === 'keep') {
        try { ofRooms.keep(ROOM, shown) } catch { continue } // there's nothing to say no to
        say({yes: has()[0], no: [sourceOf(shown.eventId)], isOff: false})
      } else if (act === 'off') {
        if (kind === 'off') continue
        const no = [...has(), sourceOf(shown.eventId)]
        page.extensions.turnOff(ROOM, shown)
        say({no, isOff: true})
      } else if (['new', 'waiting', 'off', 'changed', 'kept'].includes(kind)) {
        const isNext = COMING.findIndex(([eventId]) => eventId === shown.eventId) === COMING.findIndex(([eventId]) => eventId === decision().carried!.eventId) + 1
        await page.extensions.turnOn(ROOM, shown, sourceOf(shown.eventId), {version: `version ${shown.eventId}`, isNext})
        say({yes: sourceOf(shown.eventId), no: [], isOff: false})
      }
      await meet()
      expect([...now.refused].filter(no => now.ran.has(no) && !wanted.has(no)), 'came where they had said no').toEqual([])
    }
    server.online = true
    server.losesAnswer = false
    for (const device of [...devices, ...devices]) {
      await open(device)
      await enter()
      await look()
      await meet()
    }
    const isOnAgain = (off: Said) => all.some(({yes, knew}) => yes !== undefined && knew.has(off))
    const running = page.runs(ROOM)
    expect(running.length, 'an off holds until somebody who knew of it says yes').toBe(all.every(one => !one.isOff || isOnAgain(one)) ? 1 : 0)
    for (const device of devices) {
      await open(device)
      await enter()
      expect(page.runs(ROOM), 'the same on every device').toEqual(running)
      expect([...now.refused].filter(no => now.ran.has(no) && !wanted.has(no)), 'came where they had said no').toEqual([])
    }
    for (const one of running) {
      const isApart = (a: Said, b: Said) => !a.knew.has(b) && !b.knew.has(a)
      const noes = all.filter(({no}) => no.includes(one))
      // Who took another one without knowing of the no has decided, too, and what came after that goes with it.
      if (!wanted.has(one)) for (const no of noes) expect(all.some(other => other.yes !== undefined && isApart(no, other)), 'only came, and somebody said no').toBe(true)
      for (const later of all) {
        if (later.yes === undefined || later.yes === one) continue
        const others = all.filter(other => other !== later && !later.knew.has(other))
        const isOver = (no: Said) => later.knew.has(no) && ![...later.knew, ...others].some(({yes, knew}) => yes === one && knew.has(no))
        if (!noes.some(isOver) || others.some(({knew}) => knew.has(later))) continue
        expect(others.length, 'is back by a single word that didn’t know of a no and of the yes to another').toBeGreaterThan(1)
      }
    }
  } finally {
    close()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
}))
