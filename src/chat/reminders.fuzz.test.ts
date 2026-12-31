import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz, mostly} from '@/fuzz.testing'
import type {ChatApi, Message} from './api'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createReminders} from './reminders'

// One person with two devices, using one after the other, also before it has heard of what they did on the
// other. The server's answers and its news of changes come late, and some changes can't be saved. In the end both devices show exactly what the person was told is saved.

const step = fc.record({
  act: fc.constantFrom('set', 'set', 'set', 'remove', 'remove', 'sync', 'sync', 'wait', 'other device'),
  message: fc.nat(2), at: fc.integer({min: 1, max: 9}), ok: mostly,
})

fuzz('both devices show what was saved, whenever it comes back', 150, fc.asyncProperty(fc.array(step, {maxLength: 25}), async steps => {
  /** Every version of the list the server has had. Syncs bring them in order, but may skip some. */
  const versions: unknown[] = [null]
  const endings: (() => void)[] = []
  let ok = true
  /** How long the server's answers take. */
  let late = 0
  const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
  const createDevice = () => {
    const {engine, emit} = fakeEngine({
      account: {
        ignoredUsers: async () => [],
        // As the engine does: from the server, each time it's asked.
        sealedData: async () => {
          const content = versions.at(-1)
          for (let i = 0; i < late; i++) await Promise.resolve()
          return {content, state: content ? 'sealed' : 'plain', can_seal: true}
        },
        setSealedData: async ({content}: {content: unknown}) => {
          if (!ok) throw new Error('no')
          versions.push(structuredClone(content))
          await new Promise(resolve => setImmediate(resolve)) // so that a sync can come before the answer
          return null
        },
      },
      session: {syncStatus: async () => ({state: 'live'})},
    })
    const reminders: ChatApi['reminders'] = createReminders({engine, changed: async () => {}, onDispose: (act: () => void) => endings.push(act), userId: '@me:x'} as unknown as ChatCore, {note: () => {}, forReminder: async () => null})
    reminders.list()
    return {
      reminders,
      sync: async (turns = 0) => {
        await settle()
        late = turns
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
  const wait = async () => {
    const done = await Promise.all(open)
    open = []
    // A device that couldn't save may not have heard yet of the other's changes.
    if (done.includes(true)) expect(new Map(shownBy(devices[0])), 'at once, on the device in use').toEqual(saved)
  }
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
    } else if (act === 'sync') await sync(at)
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
}))
