import fc from 'fast-check'
import {expect, vi} from 'vitest'
import type {ChatApi, OwnExtension} from '@/chat/api'
import type {ChatCore} from '@/chat/core'
import {fakeEngine} from '@/chat/engine.testing'
import {createOwnExtensions} from '@/chat/ownExtensions'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {fuzz} from '@/fuzz.testing'
import {isSame, merge} from './merge'
import {createAccount} from './own.testing'
import {createExtensions} from './running'

// Two devices of one person, open at the same time, that hear of the account's changes late, one after the other, while
// the server now and then refuses to save. In the end both have every decision, the account has all the code, and it's quiet.

const LIST = 'dev.achat.extensions'
const step = fc.record({
  act: fc.constantFrom('put', 'put', 'on', 'off', 'off', 'remove', 'rooms', 'hear', 'hear', 'hear', 'wait', 'wait', 'refuse'),
  device: fc.nat(1), id: fc.constantFrom('one', 'two'), source: fc.constantFrom('a', 'b', 'c'), count: fc.integer({min: 1, max: 4}),
})
const wait = async (times = 10) => { for (let i = 0; i < times; i++) await new Promise(resolve => setImmediate(resolve)) }

fuzz('two devices that change things at once both end up with all of it', 60, fc.asyncProperty(fc.array(step, {maxLength: 25}), async steps => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await createAccount().createDevice().open() // for its storage
  /** Everything that was saved in the account, in that order. */
  const saved: {type: string; state: 'sealed' | 'plain'; content: unknown}[] = []
  let refuses = false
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
    const ownExtensions = createOwnExtensions({engine, changed, onDispose: () => {}} as unknown as ChatCore)
    const extensions = createExtensions({runtime: resolveFacetRuntimeSync([]), userId, safe: false, load: async () => ({default: () => []})})
    const disconnect = extensions.connect({ownExtensions, roomExtensions: {} as ChatApi['roomExtensions'], subscribe: listener => (listeners.add(listener), () => listeners.delete(listener))})
    return {
      own: extensions.own,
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
    const decided = new Map<string, OwnExtension>()
    for (const {act, device, id, source, count} of steps) {
      const {own, hear} = devices[device]
      const hash = own.list().find(each => each.id === id)?.hash
      if (act === 'hear') hear(count)
      else if (act === 'wait') await wait(count)
      else if (act === 'refuse') refuses = !refuses
      else if (act === 'put') await own.put({name: source, source, rooms: null}, id)
      else if (hash === undefined) continue
      else if (act === 'on') own.turnOn(id, hash)
      else if (act === 'off') own.turnOff(id)
      else if (act === 'remove') own.remove(id)
      else own.setRooms(id, ['!a:x'])
      const now = own.whole().find(each => each.id === id)
      if (!['hear', 'wait', 'refuse'].includes(act)) decided.set(id, decided.has(id) ? merge(decided.get(id)!, now!) : now!)
    }
    refuses = false
    dispatchEvent(new Event('online'))
    let quiet = 0
    for (let round = 0; round < 60 && quiet < 4; round++) {
      const before = saved.length
      await hearAll()
      for (const {own} of devices) await own.settled()
      quiet = saved.length === before ? quiet + 1 : 0
    }
    expect(quiet, 'quiet at last').toBe(4)
    for (const {own} of devices) {
      for (const [id, extension] of decided) expect(isSame(own.whole().find(each => each.id === id), extension), id).toBe(true)
      expect(own.isUntold()).toBe(false)
    }
    const list = saved.findLast(({type}) => type === LIST)!.content as {extensions: OwnExtension[]}
    for (const {hash, removed, name} of list.extensions) if (!removed) expect(saved.findLast(({type}) => type.endsWith(hash))?.state, `the code of ${name}`).toBe('sealed')
  } finally {
    devices.forEach(({close}) => close())
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
}))
