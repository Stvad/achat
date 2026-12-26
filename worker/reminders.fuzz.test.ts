// @vitest-environment node
import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {createTestDatabase} from './database.testing'
import {createPhone} from './decrypt.testing'
import {forgetDevice, syncReminders} from './reminders'

// Devices send versions of one list, old ones too and several at once, and some leave. The newest that
// was ever sent decides what every device that's left rings for.

const [NOW, APP] = [1000, 'https://achat.example']
const {keys} = await createPhone()
const id = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`
const LIST = id(100)
const endpoint = (device: number) => `https://web.push.apple.com/${device}`

/** Which of three reminders are in the list, and when they're due, by the list's revision. */
const versions = fc.array(fc.dictionary(fc.constantFrom('0', '1', '2'), fc.integer({min: NOW + 1, max: NOW + 9})), {minLength: 8, maxLength: 8})
const sent = fc.record({device: fc.nat(2), isOff: fc.boolean(), revision: fc.nat(7), wait: fc.nat(12)})
const step = fc.oneof({weight: 4, arbitrary: fc.array(sent, {minLength: 1, maxLength: 4})}, {weight: 1, arbitrary: fc.nat(2)})

fuzz('the newest list decides, in whichever order they arrive', 300, fc.asyncProperty(versions, fc.array(step, {maxLength: 8}), async (lists, steps) => {
  const {db, rows} = createTestDatabase()
  const devices = new Set<number>()
  let newest = -1
  const timesOf = (revision: number) => Object.entries(lists[revision]).map(([n, at]) => ({id: id(Number(n)), at}))
  for (const now of steps) {
    if (typeof now === 'number') {
      await forgetDevice(db, {list: LIST, endpoint: endpoint(now)})
      devices.delete(now)
      if (!devices.size) newest = -1 // nobody is left to remember it
      continue
    }
    // A list from a device with notifications off counts only if there's one to wake.
    const from = now.map(one => ({...one, isOff: one.isOff && devices.size > 0}))
    await Promise.all(from.map(async ({device, isOff, revision, wait}) => {
      while (wait--) await null
      expect(await syncReminders(db, {list: LIST, revision, reminders: timesOf(revision), subscription: isOff ? undefined : {endpoint: endpoint(device), keys}}, APP, NOW)).toHaveProperty('status', 200)
    }))
    for (const {device, isOff, revision} of from) {
      if (!isOff) devices.add(device)
      newest = Math.max(newest, revision)
    }
    const times = new Map(timesOf(newest).map(({id, at}) => [id, at]))
    const left = rows('SELECT * FROM reminders')
    expect(left.filter(({id, due_at}) => times.get(id as string) !== due_at), 'nothing that the newest list doesn’t have').toEqual([])
    const upToDate = now.some(({revision}) => revision === newest)
    if (upToDate) expect(rows('SELECT DISTINCT revision FROM reminder_devices')).toEqual([{revision: newest}])
  }
  // Every device says what it knows again at its next start.
  if (newest >= 0) for (const device of devices) await syncReminders(db, {list: LIST, revision: newest, reminders: timesOf(newest), subscription: {endpoint: endpoint(device), keys}}, APP, NOW)
  expect(rows('SELECT * FROM reminders')).toHaveLength(newest < 0 ? 0 : devices.size * timesOf(newest).length)
}))
