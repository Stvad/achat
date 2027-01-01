// A new recovery key, and a backup that the one they have doesn't open, with the real engine and server. All the ways that can go wrong are in
// src/engine/recovery.test.ts, where the account is made up.
import {expect, it} from 'vitest'
import {people, soon, type Started} from './achat.ts'
import {post} from './shared.ts'

const OLD = 'written before achat existed'
/** From another app, which didn't store its key. */
const FOREIGN = {algorithm: 'm.megolm_backup.v1.curve25519-aes-sha2', auth_data: {public_key: 'hSDwCYkwp1R0i33ctD73Wg2/Og0mOBr066SpjqqbTmo', signatures: {}}}

const setUp = async () => {
  const all = await people()
  const {alice, homeserver, roomId} = all
  const [id, token] = [alice.getUserId()!, alice.getAccessToken()]
  const backup = async (version = '') => {
    const answer = await fetch(`${homeserver}/_matrix/client/v3/room_keys/version${version && `/${version}`}`, {headers: {Authorization: `Bearer ${token}`}})
    return answer.ok ? (await answer.json() as {version: string}).version : null
  }
  const identity = async () => {
    const {master_keys: keys} = await (await post(`${homeserver}/_matrix/client/v3/keys/query`, token, {device_keys: {[id]: []}})).json() as {master_keys: Record<string, {keys: object}>}
    return keys[id]!.keys
  }
  const reads = ({chat}: Started, text: string) => soon(() => {
    const found = chat.messages(roomId).find(({body}) => body === text)
    expect(found?.eventId).toBeTruthy()
    return found!
  })
  return {...all, token, backup, identity, reads}
}

it('opens with a new recovery key what the one before did, messages and reminders, and only with that', async () => {
  const {roomId, open, another, recoveryKey, backup, identity, reads} = await setUp()
  const phone = await open()
  await Promise.all([phone.untilItHas(roomId), phone.unlock()])
  await phone.chat.reminders.set(await reads(phone, OLD), Date.now() + 3_600_000)
  const before = [await identity(), await backup()]
  const key = await phone.recovery.replaceRecoveryKey(phone.me)
  await phone.recovery.confirmKeySaved(phone.me, key)
  expect([await identity(), await backup()], 'only the recovery key may change').toEqual(before)
  await phone.stop()

  const laptop = await another().open()
  await laptop.untilItHas(roomId)
  await expect(laptop.unlockWith(recoveryKey)).rejects.toThrow()
  expect(await laptop.unlockWith(key)).toBe('opened')
  await reads(laptop, OLD)
  await soon(() => expect(laptop.chat.reminders.list()?.map(({text}) => text)).toEqual([OLD]))
})

it('leaves a backup alone that the recovery key doesn’t open, and deletes none for a new one', async () => {
  const {homeserver, token, roomId, open, another, recoveryKey, backup, reads, bob} = await setUp()
  const first = (await backup())!
  const {version: foreign} = await (await post(`${homeserver}/_matrix/client/v3/room_keys/version`, token, FOREIGN)).json() as {version: string}
  const tablet = await open()
  await Promise.all([tablet.untilItHas(roomId), tablet.untilBobKnowsIt()])
  expect(await tablet.unlock()).toBe('closed')
  expect([await backup(), await backup(first)]).toEqual([foreign, first])

  await bob.sendTextMessage(roomId, 'written after that')
  await reads(tablet, 'written after that')
  await tablet.recovery.turnOnBackup(tablet.me, recoveryKey)
  const own = await backup()
  expect([first, foreign]).not.toContain(own)
  expect([await backup(first), await backup(foreign)], 'they may hold the only copy of some keys').toEqual([first, foreign])
  await soon(async () => expect((await tablet.engine.rpc.encryption.keyBackupStatus()).cloud_keys).toBeGreaterThan(0))
  await tablet.stop()
  const laptop = await another().open()
  await laptop.untilItHas(roomId)
  expect(await laptop.unlock()).toBe('opened')
  await reads(laptop, 'written after that')
})
