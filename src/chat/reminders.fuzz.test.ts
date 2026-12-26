import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz, mostly} from '@/fuzz.testing'
import type {ChatApi, Message} from './api'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createReminders} from './reminders'

// One person with two devices, using one after the other, also one that hasn't heard yet of what they did on
// the other. Changes come back from the server late and some can't be saved. In the end both devices
// show exactly what the person was told is saved.

const step = fc.record({
  act: fc.constantFrom('set', 'set', 'set', 'remove', 'remove', 'sync', 'sync', 'wait', 'other device', 'other device'),
  message: fc.nat(2), at: fc.integer({min: 1, max: 9}), ok: mostly,
})

fuzz('both devices show what was saved, whenever it comes back', 150, fc.asyncProperty(fc.array(step, {maxLength: 25}), async steps => {
  /** Every version of the list the server has had. Syncs bring them in order, but may skip some. */
  const versions: unknown[] = [null]
  const endings: (() => void)[] = []
  let ok = true
  const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
  const createDevice = () => {
    let has = 0
    const {engine, emit} = fakeEngine({
      account: {
        sealedData: async () => ({content: versions[has], state: versions[has] ? 'sealed' : 'plain', can_seal: true}),
        data: async () => versions[has],
        setSealedData: async ({content}: {content: unknown}) => {
          if (!ok) throw new Error('no')
          versions.push(structuredClone(content))
          await new Promise(resolve => setImmediate(resolve)) // so that a sync can come before the answer
          return null
        },
      },
      session: {syncStatus: async () => ({state: 'live'}), accessToken: async () => 'token'},
    })
    const reminders: ChatApi['reminders'] = createReminders({engine, userId: '@me:x', homeserver: 'https://x', changed: async () => {}, onDispose: (act: () => void) => endings.push(act)} as unknown as ChatCore)
    reminders.list()
    return {
      reminders,
      sync: async (count = versions.length) => {
        await settle()
        has = Math.min(versions.length - 1, has + count)
        emit({type: 'account_data_changed', event_type: 'dev.achat.reminders'})
        await settle()
      },
    }
  }
  const devices = [createDevice(), createDevice()]
  /** What the person was told is saved. */
  const saved = new Map<string, {id: string; at: number}>()
  /** Each gives whether it was saved. */
  let open: Promise<boolean>[] = []
  const shownBy = ({reminders}: typeof devices[number]) => reminders.list()?.map(({eventId, id, at}) => [eventId, {id, at}] as const) ?? []
  /** Until all that was asked for is done. What waits for the other device's changes gets them now. */
  const wait = async () => {
    if (!open.length) return
    let done = false
    const all = Promise.all(open).finally(() => { done = true })
    for (let i = 0; i < 5 && !done; i++) await new Promise(resolve => setImmediate(resolve))
    if (!done) await devices[0].sync()
    open = []
    // A device that couldn't save may not have heard yet of the other's changes.
    if ((await all).includes(true)) expect(new Map(shownBy(devices[0])), 'at once, on the device in use').toEqual(saved)
  }
  vi.stubGlobal('fetch', async () => (versions.at(-1) ? Response.json(versions.at(-1)) : new Response('{}', {status: 404})))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  for (const {act, message, at, ok: works} of steps) {
    const eventId = `$${message}`
    const {reminders, sync} = devices[0]
    if (act === 'set' || act === 'remove') {
      if (ok !== works) await wait()
      ok = works
      const save = (saving: Promise<void>, then: () => void) => open.push(saving.then(() => { then(); return true }, () => false))
      if (act === 'set') save(reminders.set({roomId: '!r', eventId, senderName: 'Bea', body: 'x'} as Message, at),
        () => saved.set(eventId, {id: reminders.list()!.find(reminder => reminder.eventId === eventId)!.id, at}))
      else {
        await wait() // someone removes only what they see, which can be gone already
        const shown = reminders.list()?.find(reminder => reminder.eventId === eventId)
        if (shown) save(reminders.remove(shown.id), () => saved.get(eventId)?.id === shown.id && saved.delete(eventId))
      }
    } else if (act === 'sync') await sync(at % 3)
    else {
      await wait()
      if (act === 'wait') continue
      devices.reverse()
    }
  }
  await wait()
  for (const device of devices) {
    await device.sync()
    await settle()
    expect(new Map(shownBy(device))).toEqual(saved)
    expect(shownBy(device).length, 'one for each message').toBe(saved.size)
  }
  endings.forEach(act => act())
  vi.unstubAllGlobals()
}))
