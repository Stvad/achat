// Saving something sealed in the account's data, so that the server can't read it. What achat asks before that is in src/chat/sealed.test.ts.
import {expect, it, vi} from 'vitest'
import {people, soon} from './achat.ts'
import {accountData} from './shared.ts'
import {DATABASES} from './storage.ts'

const TYPE = 'dev.achat.reminders'
const SEALED = {encrypted: {iv: expect.any(String), ciphertext: expect.any(String), mac: expect.any(String)}}

it('is written only sealed, so not before the recovery key is there, and one that isn’t sealed can be read all the same', async () => {
  const {alice, homeserver, open} = await people()
  const {engine: {rpc: {account}}, unlock} = await open()
  const content = {id: 'list', revision: 1, reminders: []}
  const save = () => account.setSealedData({event_type: TYPE, content})
  await expect(save()).rejects.toMatchObject({code: 'document_locked'})
  expect(await accountData(alice, TYPE)).toBeNull()

  const older = {id: 'older', revision: 1, reminders: []}
  const at = `${homeserver}/_matrix/client/v3/user/${encodeURIComponent(alice.getUserId()!)}/account_data/${TYPE}`
  const put = await fetch(at, {method: 'PUT', headers: {Authorization: `Bearer ${alice.getAccessToken()}`}, body: JSON.stringify(older)})
  expect(put.status).toBe(200)
  const read = () => account.sealedData({event_type: TYPE})
  expect(await read()).toEqual({state: 'plain', content: older, can_seal: false})
  await unlock()
  await soon(async () => expect(await read()).toEqual({state: 'plain', content: older, can_seal: true}))

  await save()
  expect(await accountData(alice, TYPE)).toEqual(SEALED)
  expect(await read()).toEqual({state: 'sealed', content, can_seal: true})
})

it('says what’s missing when the engine can’t get at its key, and the next try saves it', async () => {
  const {alice, bob, roomId: room, open, phone} = await people()
  const achat = await open()
  await Promise.all([achat.untilItHas(room), achat.untilBobKnowsIt(), achat.unlock()])
  const {event_id: eventId} = await bob.sendTextMessage(room, 'bring the tickets')
  const message = () => achat.chat.messages(room).find(one => one.eventId === eventId && one.body === 'bring the tickets')
  await soon(() => expect(message()).toBeDefined())
  const {reminders} = achat.chat
  await soon(() => expect(reminders.list()).toEqual([]))

  let [isAsked, writes, missed] = [false, 0, 0]
  const {get} = DATABASES.IDBObjectStore!.prototype as IDBObjectStore
  const reading = vi.spyOn(DATABASES.IDBObjectStore!.prototype as IDBObjectStore, 'get').mockImplementation(function (this: IDBObjectStore, key) {
    if (!isAsked || this.name !== 'custom') return get.call(this, key)
    missed++
    throw new DOMException('No', 'UnknownError')
  })
  phone.network.between = async (request, send) => {
    if (!request.url.endsWith(TYPE)) return send(request)
    if (request.method === 'PUT') writes++
    const answer = await send(request)
    isAsked = true // the engine has its key for this one, and needs it again to write
    return answer
  }
  const saving = vi.spyOn(achat.engine.rpc.account, 'setSealedData')
  const at = Date.now() + 3_600_000
  await expect(reminders.set(message()!, at)).rejects.toThrow('Enter your recovery key first')
  expect(saving, 'or achat has refused, and not the engine').toHaveBeenCalledOnce()
  expect([writes, missed > 0, reminders.list(), await accountData(alice, TYPE)]).toEqual([0, true, [], null])

  reading.mockRestore()
  await reminders.set(message()!, at)
  expect(reminders.list()).toMatchObject([{at, eventId}])
  expect(await accountData(alice, TYPE)).toEqual(SEALED)
})
