// A new recovery key, and a backup that the one they have doesn't open, with the real engine and server. All the ways that can go wrong are in
// src/engine/recovery.test.ts, where the account is made up.
import {expect, it} from 'vitest'
import {people, soon, type Started} from './achat.ts'
import {FOREIGN_BACKUP, keysInBackup, keysOnServer, post} from './shared.ts'

const OLD = 'written before achat existed'

const setUp = async () => {
  const all = await people()
  const {alice, homeserver, roomId} = all
  const [id, token] = [alice.getUserId()!, alice.getAccessToken()!]
  const backups = `${homeserver}/_matrix/client/v3/room_keys/version`
  const reads = ({chat}: Started, text: string) => soon(() => {
    const found = chat.messages(roomId).find(({body}) => body === text)
    expect(found?.eventId).toBeTruthy()
    return found!
  })
  return {
    ...all, reads, onServer: () => keysOnServer(homeserver, id, token),
    addForeignBackup: async () => (await (await post(backups, token, FOREIGN_BACKUP)).json() as {version: string}).version,
    hasBackup: async (version: string) => (await fetch(`${backups}/${version}`, {headers: {Authorization: `Bearer ${token}`}})).ok,
  }
}

it('opens with a new recovery key what the one before did, messages and reminders, and only with that', async () => {
  const {alice, roomId, open, another, recoveryKey, onServer, reads} = await setUp()
  const phone = await open()
  await Promise.all([phone.untilItHas(roomId), phone.unlock()])
  await phone.chat.reminders.set(await reads(phone, OLD), Date.now() + 3_600_000)
  const {identity, backup} = await onServer()
  const key = await phone.recovery.replaceRecoveryKey(phone.me)
  await phone.recovery.confirmKeySaved(phone.me, key)
  expect(await onServer(), 'only the recovery key may change').toMatchObject({identity, backup})
  await phone.stop()
  alice.stopClient() // or she could pass keys on

  const laptop = await another().open()
  await laptop.untilItHas(roomId)
  await expect(laptop.unlockWith(recoveryKey)).rejects.toThrow('doesn’t match this account')
  expect(await laptop.unlockWith(key)).toBe('opened')
  await reads(laptop, OLD)
  await soon(() => expect(laptop.chat.reminders.list()?.map(({text}) => text)).toEqual([OLD]))
})

it('leaves a backup alone that the recovery key doesn’t open, and deletes none for a new one', async () => {
  const {alice, bob, roomId, open, another, recoveryKey, onServer, addForeignBackup, hasBackup, reads} = await setUp()
  const first = (await onServer()).backup!
  const foreign = await addForeignBackup()
  const tablet = await open()
  await Promise.all([tablet.untilItHas(roomId), tablet.untilBobKnowsIt()])
  expect(await tablet.unlock()).toBe('closed')
  expect([(await onServer()).backup, await hasBackup(first)]).toEqual([foreign, true])

  await bob.sendTextMessage(roomId, 'written after that')
  await reads(tablet, 'written after that')
  await tablet.recovery.turnOnBackup(tablet.me, recoveryKey)
  const own = (await onServer()).backup
  expect([first, foreign]).not.toContain(own)
  expect([await hasBackup(first), await hasBackup(foreign)], 'they may hold the only copy of some keys').toEqual([true, true])
  await keysInBackup(alice, 1)
  await tablet.stop()
  alice.stopClient() // or she could pass keys on
  const laptop = await another().open()
  await laptop.untilItHas(roomId)
  expect(await laptop.unlock()).toBe('opened')
  await reads(laptop, 'written after that')
})
