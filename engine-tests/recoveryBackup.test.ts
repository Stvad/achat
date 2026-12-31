// A backup that the recovery key doesn't open: because another app made a new one and kept its key, or only because a request failed. It may hold the only copy of
// some keys, so nothing may delete it, and nothing but the person may decide on a new one.
import {expect, it} from 'vitest'
import {FOREIGN_BACKUP, stateOf} from './accounts.ts'
import {type Achat, people, soon} from './achat.ts'
import {keysInBackup} from './shared.ts'

const backups = async () => {
  const all = await people()
  const {alice, homeserver} = all
  const ask = (path: string, method = 'GET', body?: object) => fetch(`${homeserver}/_matrix/client/v3/${path}`, {method, headers: {Authorization: `Bearer ${alice.getAccessToken()}`}, body: body && JSON.stringify(body)})
  const current = async () => (await (await ask('room_keys/version')).json() as {version?: string}).version
  return {
    ...all, current,
    has: async (version: string) => (await ask(`room_keys/version/${version}`)).ok,
    remove: async (version: string) => { await ask(`room_keys/version/${version}`, 'DELETE') },
    /** Another app makes a new one, and its key is nowhere. */
    makeForeign: async () => (await (await ask('room_keys/version', 'POST', FOREIGN_BACKUP)).json() as {version: string}).version,
    /** As another app does it, for the whole account. */
    turnOff: () => ask(`user/${encodeURIComponent(alice.getUserId()!)}/account_data/m.key_backup`, 'PUT', {enabled: false}),
    first: (await current())!,
  }
}
/** Opens the room, and waits until it says that. */
const reads = async ({chat, untilItHas}: Achat, roomId: string, text: string) => {
  await untilItHas(roomId)
  await soon(() => expect(chat.messages(roomId).map(({body}) => body)).toContain(text))
}

it('loses nothing by a request that fails while unlocking, and opens the backup at the next try', async () => {
  const {roomId, phone, open, current, first} = await backups()
  const achat = await open()
  phone.network.between = async (request, send) => request.method === 'GET' && /account_data\/m\.megolm_backup\.v1/.test(request.url) ? Response.json({}, {status: 502}) : send(request)
  await expect(achat.unlock()).rejects.toThrow()
  expect(await current()).toBe(first)
  phone.network.between = null
  expect(await achat.unlock()).toBe('opened')
  expect(await current()).toBe(first)
  await reads(achat, roomId, 'written before achat existed')
})

it('leaves a backup as it is that another app made, and says that the key doesn’t open it', async () => {
  const {bob, roomId, open, current, has, makeForeign, first} = await backups()
  const theirs = await makeForeign()
  const achat = await open()
  expect(await achat.unlock()).toBe('closed')
  await achat.untilBobKnowsIt()
  await bob.sendTextMessage(roomId, 'written after that')
  await reads(achat, roomId, 'written after that')
  await achat.stop()
  const state = stateOf(await open())
  await soon(() => expect(state()).toBe('unopened'))
  expect([await current(), await has(first)]).toEqual([theirs, true])
})

it('makes a new backup when told to, which the same recovery key opens, and keeps the old ones and their keys', async () => {
  const {alice, bob, roomId, recoveryKey, open, another, current, has, makeForeign, first} = await backups()
  const keyOfFirst = Buffer.from((await alice.getCrypto()!.getSessionBackupPrivateKey())!).toString('base64').replace(/=+$/, '')
  const {publicKey} = (await alice.getCrypto()!.getKeyBackupInfo().then(info => ({publicKey: (info!.auth_data as {public_key: string}).public_key})))
  const theirs = await makeForeign()
  const achat = await open()
  await achat.unlock()
  await achat.untilBobKnowsIt()
  await bob.sendTextMessage(roomId, 'written after that')
  await reads(achat, roomId, 'written after that')
  await achat.recovery.turnOnBackup(achat.me, recoveryKey)
  const made = await current()
  expect([first, theirs]).not.toContain(made)
  expect([await has(first), await has(theirs)]).toEqual([true, true])
  expect(await alice.secretStorage.get(`dev.achat.old_backup.${publicKey}` as never), 'the recovery key opened the first one, so it still leads there').toBe(keyOfFirst)
  await keysInBackup(alice, 1)
  await achat.stop() // or the next one could get them from here
  const laptop = await another().open()
  expect(await laptop.unlock()).toBe('opened')
  await reads(laptop, roomId, 'written after that')
})

it('turns on again a backup that another app turned off, for good', async () => {
  const {alice, recoveryKey, open, current, turnOff, first} = await backups()
  await turnOff()
  const achat = await open()
  expect(await achat.unlock()).toBe('off')
  await achat.recovery.turnOnBackup(achat.me, recoveryKey)
  expect(await alice.getAccountDataFromServer('m.key_backup' as never)).toEqual({enabled: true})
  await achat.stop()
  const state = stateOf(await open())
  await soon(() => expect(state()).toBe('ready'))
  expect(await current()).toBe(first)
})

it('notices at its next start that another app deleted the backup, and makes a new one when told to', async () => {
  const {recoveryKey, open, current, remove, first} = await backups()
  const before = await open()
  await before.unlock()
  await before.stop()
  await remove(first)
  const achat = await open()
  const state = stateOf(achat)
  await soon(() => expect(state()).toBe('unopened'))
  expect(await achat.unlock()).toBe('none')
  expect(await current()).toBeUndefined()
  await achat.recovery.turnOnBackup(achat.me, recoveryKey)
  await soon(() => expect(state()).toBe('ready'))
  expect(await current()).toBeDefined()
})
