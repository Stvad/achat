import fc from 'fast-check'
import {expect, vi} from 'vitest'
import type {OwnExtension} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import type {ChatCore} from '@/chat/core'
import {fakeEngine} from '@/chat/engine.testing'
import {createOwnExtensions} from '@/chat/ownExtensions'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {hashOf} from '@/chat/hash'
import {fuzz} from '@/fuzz.testing'
import {isOn} from './merge'
import {createAccount, createRecord} from './own.testing'
import {createExtensions} from './running'

// Two devices of one person, open at the same time, that hear of the account's changes late, one after the other, while
// the server now and then refuses to save. In the end both have every decision, the account has all the code, the conversation knows what's on there, and it's quiet.

const LIST = 'dev.achat.extensions'
const step = fc.record({
  act: fc.constantFrom('put', 'put', 'on', 'off', 'off', 'remove', 'rooms', 'hear', 'hear', 'hear', 'wait', 'wait', 'refuse', 'yes', 'yes', 'no', 'no', 'new version', 'keep'),
  device: fc.nat(1), id: fc.constantFrom('one', 'two'), source: fc.constantFrom('a', 'b', 'c'), count: fc.integer({min: 1, max: 4}),
})
const ROOM = '!a:x'
const wait = async (times = 10) => { for (let i = 0; i < times; i++) await new Promise(resolve => setImmediate(resolve)) }

fuzz('two devices that change things at once both end up with all of it', 60, fc.asyncProperty(fc.array(step, {maxLength: 25}), async steps => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await createAccount().createDevice().open() // for its storage
  /** Everything that was saved in the account, in that order. */
  const saved: {type: string; state: 'sealed' | 'plain'; content: unknown}[] = []
  let refuses = false
  /** What the conversation was told last that they have on there, if anything. */
  let told: ReadonlyMap<string, string> | undefined
  let timesTold = 0
  /** Of the extension that a room carries. */
  let version = 1
  const carried = () => ({id: 'poll', eventId: `$${version}`, addedBy: '@bob:x'})
  const createDevice = (userId: string) => {
    let heard = 0
    const listeners = new Set<() => void>()
    const save = (state: 'sealed' | 'plain') => async ({event_type: type, content}: {event_type: string; content: unknown}) => {
      await wait(1)
      if (refuses) throw new Error('refused')
      saved.push({type, state, content: structuredClone(content)})
      await wait(1)
      return null
    }
    const {engine, emit} = fakeEngine({
      account: {
        sealedData: async ({event_type}: {event_type: string}) => {
          const found = saved.slice(0, heard).findLast(({type}) => type === event_type)
          return {state: found?.state ?? 'plain', content: structuredClone(found?.content ?? null), can_seal: true}
        },
        setSealedData: save('sealed'), setData: save('plain'),
      },
      session: {syncStatus: async () => ({state: 'live'})},
    })
    const changed = async () => void setImmediate(() => listeners.forEach(listener => listener()))
    /** What it's just telling, which shows at once (`src/chat/values.ts`). One goes out after the other, and only the last of those that wait. */
    let telling: ReadonlyMap<string, string> | undefined
    let before = Promise.resolve()
    const whoHas = {
      in: () => new Map((telling ?? told) && [['@me:x', (telling ?? told)!]]),
      tell: (_: string, on: ReadonlyMap<string, string>) => {
        telling = on
        const sending = before.then(async () => {
          if (telling !== on) return
          await wait(1)
          try {
            if (refuses) throw new Error('refused')
            told = on
            timesTold++
          } finally {
            if (telling === on) telling = undefined
            await changed()
          }
        })
        before = sending.catch(() => {})
        return sending
      },
    }
    const ownExtensions = createOwnExtensions({engine, changed, onDispose: () => {}} as unknown as ChatCore)
    const extensions = createExtensions({runtime: resolveFacetRuntimeSync([]), userId, safe: false, load: async () => ({default: () => []})})
    let isLive = true
    const disconnect = extensions.connect(standIn({ownExtensions, whoHas, live: () => isLive, room: id => ({id, invited: false, replaced: false, unreadInRoom: 0, quietNews: false, newOnlyInThreads: 0}), roomExtensions: {list: roomId => extensions.own.ofRooms.opened().get(roomId) ?? [], load: async (_, {eventId}) => ({source: eventId}), look: async () => ({hash: '', name: null})}, roomSettings: {isOpenToAll: () => false}, subscribe: listener => (listeners.add(listener), () => listeners.delete(listener))}))
    return {
      own: extensions.own, extensions,
      /** The connection is gone for a moment, and back. */
      reconnect: async () => {
        for (isLive of [false, true]) {
          await changed()
          await wait(2)
        }
      },
      hear: (count = Infinity) => {
        heard = Math.min(saved.length, heard + count)
        emit({type: 'account_data_changed', event_type: LIST})
      },
      close: () => {
        disconnect()
        extensions.dispose()
      },
    }
  }
  const devices = [createDevice('phone'), createDevice('tablet')]
  const hearAll = async () => {
    devices.forEach(({hear}) => hear())
    await wait()
  }
  try {
    const [phone, tablet] = devices
    await phone.own.put({name: 'first', source: 'first', rooms: null}, 'first')
    while (!tablet.own.asking()) await hearAll()
    await tablet.own.accept(tablet.own.asking()!, new Set(['first']))
    await hearAll()
    const record = createRecord()
    const enter = () => devices.forEach(({extensions}) => extensions.follow(ROOM, [carried()]))
    enter()
    for (const {act, device, id: ofOwn, source, count} of steps) {
      const {own, extensions, hear} = devices[device]
      const id = ['yes', 'no', 'keep'].includes(act) ? `${ROOM} poll` : ofOwn
      const before = own.whole().find(each => each.id === id)?.hash
      const shown = own.list().find(each => each.id === id)
      if (act === 'hear') hear(count)
      else if (act === 'wait') await wait(count)
      else if (act === 'refuse') refuses = !refuses
      else if (act === 'new version') {
        version++
        enter()
      } else if (act === 'yes') {
        // While that waited, this device can have heard of a no on the other one. Then it asks again.
        try { await extensions.turnOn(ROOM, carried(), `$${version}`) } catch { continue }
      }
      else if (act === 'no') extensions.turnOff(ROOM, carried())
      else if (act === 'keep') {
        if (extensions.state(ROOM, carried()).kind !== 'changed' || !own.ofRooms.on().length) continue
        try { own.ofRooms.keep(ROOM, carried()) } catch { continue } // what came in an older list doesn't run before they've looked at it
      } else if (act === 'put') {
        try { await own.put({name: source, source, rooms: null}, id) } catch { continue } // the same
      } else if (!shown) continue
      else if (act === 'on') {
        try { await own.turnOn(shown, shown.hash) } catch { continue } // the same
      }
      else if (act === 'off') own.turnOff(id)
      else if (act === 'remove') own.remove(id)
      else {
        try { await own.setRooms(id, ['!a:x']) } catch { continue } // the same
      }
      const now = own.whole().find(each => each.id === id)?.hash
      if (act === 'put' || act === 'yes') record.say(device, id, {isOn: true, hash: await hashOf(act === 'put' ? source : `$${version}`)})
      else if (act === 'on') record.say(device, id, {isOn: true})
      // Where it counts is changed together with the code, and of two such changes at once only one stays.
      else if (act === 'rooms' || act === 'keep') record.say(device, id, {hash: now})
      else if (act === 'off' || act === 'remove' || act === 'no') record.say(device, id, now && now === before ? {isOn: false} : {isOn: false, hash: now})
    }
    refuses = false
    dispatchEvent(new Event('online'))
    for (const {reconnect} of devices) await reconnect()
    /** What was decided on the other device is told once that had the time to. */
    const realNow = Date.now
    let later = 0
    vi.spyOn(Date, 'now').mockImplementation(() => realNow() + later)
    let quiet = 0
    for (let round = 0; round < 60 && quiet < 4; round++) {
      const before = saved.length + timesTold
      await hearAll()
      for (const {own} of devices) await own.settled()
      later += 10_000
      for (const {reconnect} of devices) await reconnect()
      quiet = saved.length + timesTold === before ? quiet + 1 : 0
    }
    expect(quiet, 'quiet at last').toBe(4)
    const known = (own: typeof phone.own) => own.whole().map(({id, hash, rooms, removed, offs, kept}) => JSON.stringify([id, hash, rooms, removed, isOn({offs}), kept])).sort()
    const last = phone.own.whole().find(({id}) => id === `${ROOM} poll`)
    expect(told?.get('poll'), 'what the conversation knows').toBe(last && isOn(last) && last.hash ? last.carried!.eventId : undefined)
    const expected = !last ? 'new' : last.carried!.eventId !== carried().eventId ? last.kept === carried().eventId && isOn(last) && last.hash ? 'kept' : 'changed' : isOn(last) && last.hash ? 'failed' : 'off' // its code does nothing
    for (const {own, extensions} of devices) {
      // A yes that comes in an older list has to be asked about: the server could have made that up from old ones.
      const state = extensions.state(ROOM, carried())
      if (!(expected === 'failed' && state.kind === 'waiting')) expect(state.kind).toBe(expected)
      expect(known(own), 'the same on both').toEqual(known(phone.own))
      for (const id of record.ids()) {
        const one = own.whole().find(each => each.id === id)!
        record.judge(id, {isOn: isOn(one), hash: one.hash})
      }
      expect(own.isUntold()).toBe(false)
    }
    const list = saved.findLast(({type}) => type === LIST)!.content as {extensions: OwnExtension[]}
    for (const {at, removed, name, carried: about} of list.extensions) if (!removed && !about) expect(saved.findLast(({type}) => type.endsWith(at))?.state, `the code of ${name}`).toBe('sealed')
  } finally {
    devices.forEach(({close}) => close())
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
}))
