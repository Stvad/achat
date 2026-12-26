import fc from 'fast-check'
import {expect, vi} from 'vitest'
import type {OwnExtension} from '@/chat/api'
import {fuzz} from '@/fuzz.testing'
import {isSame, merge} from './merge'
import {createAccount} from './own.testing'

// One person with three devices, using one after the other, with and without a connection, and a server that now and then
// brings back an older list. A device runs only what was agreed to there. In the end no decision is lost.

const step = fc.record({
  act: fc.constantFrom('go to', 'go to', 'put', 'put', 'on', 'off', 'off', 'remove', 'rooms', 'agree', 'connection', 'old list', 'wait'),
  device: fc.nat(2), id: fc.constantFrom('one', 'two'), source: fc.constantFrom('a', 'b', 'c'), which: fc.nat(20),
})

fuzz('no decision is lost, and nothing runs that wasn’t agreed to on that device', 60, fc.asyncProperty(fc.array(step, {maxLength: 25}), async steps => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {server, createDevice, tell, settle, close} = createAccount()
  try {
    const devices = [0, 1, 2].map(() => ({...createDevice(), agreed: false, own: new Set<string>()}))
    /** Everything that was decided, as it was then. */
    const decided = new Map<string, OwnExtension>()
    let [now, page] = [devices[0], await devices[0].open()]
    const open = async (device: typeof now) => { [now, page] = [device, await device.open()] }
    const note = (id: string) => {
      const extension = page.own.whole().find(each => each.id === id)!
      decided.set(id, decided.has(id) ? merge(decided.get(id)!, extension) : extension)
    }
    const agree = async () => {
      const asked = page.own.asking()
      if (asked) await page.own.accept(asked, new Set(asked.items.map(({id}) => id)))
      now.agreed = true
      await settle()
    }
    for (const {act, device, id, source, which} of steps) {
      const {own} = page
      const isThere = own.list().some(each => each.id === id)
      if (act === 'go to') await open(devices[device])
      else if (act === 'connection') server.online = !server.online
      else if (act === 'old list') {
        server.shows = server.lists[which % server.lists.length]
        await tell()
      } else if (act === 'agree') await agree()
      else if (act === 'put') {
        now.own.add(source)
        await own.put({name: source, source, rooms: null}, id)
        note(id)
      } else if (act !== 'wait' && isThere) {
        if (act === 'on') own.turnOn(id, own.list().find(each => each.id === id)!.hash)
        else if (act === 'off') own.turnOff(id)
        else if (act === 'remove') own.remove(id)
        else own.setRooms(id, ['!a:x'])
        note(id)
      }
      if (act === 'wait') await settle()
      if (!now.agreed) expect([...now.ran].filter(ran => !now.own.has(ran)), 'not agreed to here').toEqual([])
    }
    server.online = true
    server.shows = undefined
    for (let round = 0; round < 2; round++) {
      for (const device of devices) {
        await open(device)
        await agree()
      }
    }
    const wanted = [...decided.values()].filter(({on, removed}) => on && !removed).map(({name}) => name).sort()
    for (const device of devices) {
      await open(device)
      for (const [id, extension] of decided) {
        const here = page.own.whole().find(each => each.id === id)
        // A list where nothing is left has nothing to agree to, so a device may not follow it.
        expect(isSame(here, extension) || (extension.removed && !here), `${id} on every device`).toBe(true)
      }
      expect(page.runs('!a:x')).toEqual([...new Set(wanted)])
    }
  } finally {
    close()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
}))
