// Somebody makes a recovery key, loses one, or has none any more. How it's shown and saved is in src/app/recovery/*.test.tsx.
import {expect, it, vi} from 'vitest'
import {decodeRecoveryKey} from '../src/engine/recoveryKey.ts'
import {approved, isUpload, keysOf, newAccount, newcomer} from './accounts.ts'
import {people, type Phone, reads, soon, type Started} from './achat.ts'
import {answerOf} from './databases.ts'
import {accountData, encryption, seesAsVerified, untilHeard} from './shared.ts'
import {withholdAccountDataKey} from './storage.ts'

const DOESNT_FIT = 'doesn’t match this account'
const UNSAVED = 'achat.recovery-key-unsaved'

/** Carol, who has only ever used achat, and Bob, who shares a room with her. */
const carolAndBob = async () => {
  const carol = await newAccount()
  const {phone, open, achat} = carol
  const bob = await (await newcomer()).element()
  const {room_id: roomId} = await bob.createRoom({name: 'Old times', invite: [carol.id], initial_state: [encryption]})
  await achat.untilItHas(roomId)
  await achat.chat.joining.join({address: roomId, via: []})
  await untilHeard(bob, 'Bob to see her', () => bob.getRoom(roomId)?.getJoinedMemberCount() === 2)
  return {carol, bob, phone, open, achat, roomId}
}

it('brings back the messages on a new device with the last key that was made, and with no earlier one', async () => {
  const {carol, bob, phone, open, achat, roomId} = await carolAndBob()
  await bob.sendTextMessage(roomId, 'written before there was a key')
  await reads(achat, roomId, 'written before there was a key')
  const lost = await achat.recovery.createRecoveryKey(achat.me)
  await achat.stop() // before they show that they saved it
  const again = await open()
  expect(phone.localStorage.getItem(UNSAVED)).toBe(carol.id)
  const key = await again.recovery.replaceRecoveryKey(again.me)
  await again.recovery.confirmKeySaved(again.me, key)
  expect(phone.localStorage.getItem(UNSAVED)).toBeNull()
  await again.stop() // the phone is lost
  const next = await carol.device().open()
  await next.untilItHas(roomId)
  await soon(() => expect(next.chat.messages(roomId).map(({kind}) => kind)).toContain('undecryptable'))
  await expect(next.unlockWith(lost)).rejects.toThrow(DOESNT_FIT)
  expect(await next.unlockWith(key)).toBe('opened')
  await reads(next, roomId, 'written before there was a key')
})

it('shows other apps that this device is hers', async () => {
  const {carol, bob, achat} = await carolAndBob()
  await achat.recovery.createRecoveryKey(achat.me)
  const {device_id: device} = achat.me.session
  const element = await carol.element()
  await untilHeard(element, 'her other app to see achat as verified', () => seesAsVerified(element, carol.id, device))
  await untilHeard(bob, 'Bob’s app to see it too', () => seesAsVerified(bob, carol.id, device))
})

/** All that's in it, as text. Bytes are read as Latin-1, so a key among them still shows. */
const read = (value: unknown, within: readonly object[] = []): string => {
  if (value instanceof ArrayBuffer) value = new Uint8Array(value)
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('latin1')
  if (Array.isArray(value) && value.every(item => typeof item === 'number')) return Buffer.from(value).toString('latin1')
  if (!value || typeof value !== 'object') return String(value)
  if (within.includes(value)) return ''
  const more = value instanceof Error ? [value.message, value.stack, value.cause] : value instanceof Map || value instanceof Set ? [...value] : []
  return [...Object.values(value), ...more].map(item => read(item, [...within, value])).join('\n')
}
const storedOn = async ({databases, localStorage, sessionStorage}: Phone) => {
  const texts = [JSON.stringify(localStorage), JSON.stringify(sessionStorage)]
  for (const {name} of await databases.databases()) {
    const database = await answerOf(databases.open(name!))
    for (const store of database.objectStoreNames) texts.push(read(await answerOf(database.transaction(store).objectStore(store).getAll())))
    database.close()
  }
  return texts.join('\n')
}

it('puts the key in no request, log or storage', async () => {
  const said = (['log', 'info', 'debug', 'warn', 'error'] as const).map(how => vi.spyOn(console, how))
  const {phone, achat} = await carolAndBob()
  const sent: string[] = []
  phone.network.between = async (request, send) => {
    sent.push(request.url, JSON.stringify([...request.headers]), await request.clone().text())
    return send(request)
  }
  const first = await achat.recovery.createRecoveryKey(achat.me)
  const second = await achat.recovery.replaceRecoveryKey(achat.me)
  const whileShown = await storedOn(phone)
  await achat.recovery.confirmKeySaved(achat.me, second)
  await achat.stop()
  const places = {whileShown, stored: await storedOn(phone), sent: sent.join('\n'), said: read(said.map(({mock}) => mock.calls))}
  expect([sent.length > 20, whileShown.includes(achat.me.session.user_id), places.stored.includes(achat.me.session.device_id)], 'or this looks in the wrong places').toEqual([true, true, true])
  const formsOf = (key: string) => {
    const bytes = Buffer.from(decodeRecoveryKey(key)!)
    return [key, key.replaceAll(' ', ''), bytes.toString('latin1'), bytes.toString('base64').replace(/=+$/, '')]
  }
  for (const [place, text] of Object.entries(places)) for (const form of [first, second].flatMap(formsOf)) expect(text.includes(form), place).toBe(false)
})

const remindOf = async ({chat}: Started, roomId: string, text: string) => {
  await chat.reminders.set(chat.messages(roomId).find(({body}) => body === text)!, Date.now() + 3_600_000)
}
const remindersOf = ({chat}: Started) => () => chat.reminders.list()?.map(({text}) => text)

it('makes another key for the same account, which opens all that the old one did, reminders too', async () => {
  const {roomId, recoveryKey: old, open, another} = await people()
  const achat = await open()
  await achat.unlock()
  await reads(achat, roomId, 'written before achat existed')
  await remindOf(achat, roomId, 'written before achat existed')
  const before = await keysOf(achat)
  const key = await achat.recovery.replaceRecoveryKey(achat.me)
  await achat.recovery.confirmKeySaved(achat.me, key)
  const now = await keysOf(achat)
  expect(now.recoveryKey).not.toBe(before.recoveryKey)
  expect(now, 'only the recovery key').toEqual({...before, recoveryKey: now.recoveryKey})
  await achat.stop()
  const laptop = await another().open()
  await expect(laptop.unlockWith(old)).rejects.toThrow(DOESNT_FIT)
  expect(await laptop.unlockWith(key)).toBe('opened')
  await soon(() => expect(remindersOf(laptop)()).toEqual(['written before achat existed']))
  await reads(laptop, roomId, 'written before achat existed')
})

const KEPT = ['written before achat existed']
/** The recovery keys, by id, that open the engine's own key. */
const openers = async (user: Parameters<typeof accountData>[0]) => Object.keys((await accountData(user, 'dev.zirco.msc4483.account_data.key') as {encrypted: object}).encrypted)
/** A phone with a reminder, which couldn't read the key of its reminders just while it made a recovery key. So that one doesn't open them. */
const withIncompleteKey = async () => {
  const {alice, roomId, phone, open, another} = await people()
  const achat = await open()
  await achat.unlock()
  await reads(achat, roomId, KEPT[0]!)
  await remindOf(achat, roomId, KEPT[0]!)
  const withheld = withholdAccountDataKey()
  const incomplete = await achat.recovery.replaceRecoveryKey(achat.me)
  expect(withheld.missed()).toBeGreaterThan(0)
  expect(await openers(alice), 'only the one before').toHaveLength(1)
  return {alice, phone, open, another, achat, withheld, incomplete}
}

it('keeps the reminders when it can’t read their key just while it makes a recovery key, which isn’t called saved then, and the next one opens them', async () => {
  const {another, achat, withheld, incomplete} = await withIncompleteKey()
  const {recovery, me, chat} = achat
  await expect(chat.reminders.dropUnreadable(), 'not knowing isn’t the same as lost').rejects.toThrow('couldn’t be read just now')
  withheld.end()
  await expect(recovery.confirmKeySaved(me, incomplete)).rejects.toThrow('go back and make another')
  await chat.reminders.dropUnreadable() // as the screen would, if it took the key for saved
  await soon(() => expect(remindersOf(achat)()).toEqual(KEPT))
  const key = await recovery.replaceRecoveryKey(me)
  await recovery.confirmKeySaved(me, key)
  await achat.stop()
  const laptop = await another().open()
  expect(await laptop.unlockWith(key)).toBe('opened')
  await soon(() => expect(remindersOf(laptop)()).toEqual(KEPT))
})

it('makes no second key for reminders on a device where a recovery key is entered that doesn’t open the one there is, and shows them once it does', async () => {
  const {alice, open, another, achat, withheld, incomplete} = await withIncompleteKey()
  withheld.end()
  await achat.stop()
  const before = await openers(alice)
  const laptop = await another().open()
  expect(await laptop.unlockWith(incomplete), 'it opens the messages').toBe('opened')
  expect(await openers(alice)).toEqual(before)
  const hasKey = async () => (await laptop.engine.rpc.encryption.status()).account_data_key
  expect([await hasKey(), remindersOf(laptop)()], 'so Settings still asks for it').toEqual([false, undefined])
  const phone = await open()
  expect(await phone.unlockWith(incomplete)).toBe('opened')
  expect(await openers(alice), 'the phone puts its own there').toHaveLength(2)
  await soon(() => expect(remindersOf(phone)()).toEqual(KEPT))
  await laptop.unlockWith(incomplete)
  await soon(() => expect(remindersOf(laptop)()).toEqual(KEPT))
})

it('makes a key for reminders if the account’s entry for it was emptied', async () => {
  const {alice, roomId, open, homeserver} = await people()
  const entry = `${homeserver}/_matrix/client/v3/user/${encodeURIComponent(alice.getUserId()!)}/account_data/dev.zirco.msc4483.account_data.key`
  expect((await fetch(entry, {method: 'PUT', headers: {Authorization: `Bearer ${alice.getAccessToken()}`}, body: '{}'})).status).toBe(200)
  const achat = await open()
  expect(await achat.unlock()).toBe('opened')
  expect(await openers(alice)).toHaveLength(1)
  await reads(achat, roomId, KEPT[0]!)
  await remindOf(achat, roomId, KEPT[0]!)
  await soon(() => expect(remindersOf(achat)()).toEqual(KEPT))
})

it('goes on saying that a recovery key isn’t saved when it’s entered here and still doesn’t open the reminders', async () => {
  const {phone, achat, withheld, incomplete} = await withIncompleteKey()
  const isNoted = () => phone.localStorage.getItem(UNSAVED) !== null
  expect(await achat.unlockWith(incomplete)).toBe('opened')
  expect(isNoted()).toBe(true)
  withheld.end()
  expect(await achat.unlockWith(incomplete)).toBe('opened')
  expect(isNoted(), 'now it does').toBe(false)
})

it('shows the reminders by itself once it can read their key', async () => {
  const {achat: first, open, withheld} = await withIncompleteKey()
  await first.stop()
  const warned = vi.spyOn(console, 'warn')
  const achat = await open()
  expect(remindersOf(achat)()).toBeUndefined()
  // The list itself has asked, and not only the engine for its status.
  await soon(() => expect(warned.mock.calls.flat().join()).toContain('dev.achat.reminders couldn’t be read'))
  withheld.end()
  await soon(() => expect(remindersOf(achat)()).toEqual(KEPT))
})

const APPROVE = 'https://account.example/?action=org.matrix.cross_signing_reset'

it('starts over once that’s approved on the server’s page, and changes nothing before, or when it’s called off', async () => {
  const {me: user, bob, roomId, open, another} = await people()
  const old = await open()
  await old.unlock()
  await reads(old, roomId, 'written before achat existed')
  await remindOf(old, roomId, 'written before achat existed')
  await old.stop()
  const {phone, open: openLast} = another()
  const last = await openLast()
  await last.untilServerKnowsIt()
  const before = await keysOf(last)
  let isApproved = false
  /** The identities that it wanted to upload, in the order of asking. */
  const asked: string[] = []
  // The part of the server's page, which the test server doesn't have.
  phone.network.between = async (request, send) => {
    if (!isUpload(request)) return send(request)
    asked.push(JSON.stringify((await request.clone().json() as {master_key: object}).master_key))
    return isApproved ? send(await approved(request, user)) : Response.json({session: 'dummy', flows: [{stages: ['m.oauth']}], params: {'m.oauth': {url: APPROVE}}}, {status: 401})
  }
  const {recovery, me, chat} = last
  expect(await recovery.startOver(me)).toEqual({step: 'approve', url: APPROVE})
  const calledOff = expect(recovery.finishStartingOver(me)).rejects.toThrow()
  await soon(() => expect(asked.length).toBeGreaterThan(2))
  await recovery.cancelStartingOver(me)
  await calledOff
  expect(await keysOf(last)).toEqual(before)
  const first = asked.at(-1)
  await recovery.startOver(me)
  const finishing = recovery.finishStartingOver(me)
  // The one that was called off can ask once more, up to half a second later. Approved then, it would go on beside this one.
  await soon(() => expect(asked.filter(one => one !== first).length).toBeGreaterThan(2))
  isApproved = true
  const key = await finishing
  await recovery.confirmKeySaved(me, key)
  const now = await keysOf(last)
  for (const part of ['identity', 'backup', 'recoveryKey'] as const) expect(now[part], part).not.toBe(before[part])
  await chat.reminders.dropUnreadable() // as the screen does then
  await last.untilBobKnowsIt()
  await bob.sendTextMessage(roomId, 'written after starting over')
  await reads(last, roomId, 'written after starting over')
  await remindOf(last, roomId, 'written after starting over')
  await soon(() => expect(remindersOf(last)()).toEqual(['written after starting over']))
})
