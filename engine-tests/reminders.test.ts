// Being reminded of a message: that the server can read nothing of it, and that all of a person's devices have it. What's kept of a message is in src/chat/reminders.test.ts,
// how it looks in src/features/reminders/reminders.test.tsx, and what our server is told in worker/reminderPush.test.ts.
import {expect, inject, it} from 'vitest'
import {people, soon, type Started} from './achat.ts'
import {PASSWORD} from './shared.ts'

const HOUR = 3_600_000
const WORDS = 'can you bring the tickets?'
const seen = ({chat}: Started) => chat.reminders.list()?.map(({at, eventId, text}) => ({at, eventId, text}))

it('is saved only once the server can’t read it, and is there after a restart and on another device, where it can be moved and removed', async () => {
  const {alice, bob, roomId: room, open, another} = await people()
  const onServer = async () => {
    const answer = await fetch(`${inject('homeserver')}/_matrix/client/v3/user/${encodeURIComponent(alice.getUserId()!)}/account_data/dev.achat.reminders`, {headers: {authorization: `Bearer ${alice.getAccessToken()}`}})
    return answer.ok ? answer.text() : answer.status
  }
  const phone = await open()
  await Promise.all([phone.untilItHas(room), phone.untilBobKnowsIt()])
  phone.chat.messages(room)
  const {event_id: eventId} = await bob.sendTextMessage(room, WORDS)
  const message = () => phone.chat.messages(room).find(one => one.eventId === eventId && one.body === WORDS)
  await soon(() => expect(message()).toBeDefined())
  const at = Date.now() + HOUR
  await expect(phone.chat.reminders.set(message()!, at)).rejects.toThrow('Enter your recovery key first')
  expect(await onServer(), 'nothing that it could read').toBe(404)

  await phone.unlock()
  await soon(() => expect(seen(phone)).toEqual([]))
  await phone.chat.reminders.set(message()!, at)
  expect(seen(phone)).toEqual([{at, eventId, text: WORDS}])
  const saved = await onServer()
  expect(saved).toContain('ciphertext')
  for (const secret of [room, eventId, WORDS, String(at), 'reminders', 'revision']) expect(saved).not.toContain(secret)
  await phone.stop()

  const again = await open()
  await soon(() => expect(seen(again)).toEqual([{at, eventId, text: WORDS}]))
  const tablet = await another().open()
  expect(tablet.chat.reminders.list(), 'before the key is there').toBeNull()
  await tablet.unlock()
  await soon(() => expect(seen(tablet)).toEqual([{at, eventId, text: WORDS}]))
  const [{id}] = tablet.chat.reminders.list()!
  await tablet.chat.reminders.move(id, at + HOUR)
  await soon(() => expect(seen(again)).toEqual([{at: at + HOUR, eventId, text: WORDS}]))
  await again.chat.reminders.remove(id)
  await soon(() => expect(seen(tablet)).toEqual([]))
})

it('knows which of her devices are to be woken: not those of other apps, nor one that was signed out from elsewhere', async () => {
  const {alice, me, open} = await people()
  const {chat} = await open()
  const matrix = async (method: string, path: string, body: object, token = alice.getAccessToken()!) =>
    (await fetch(`${inject('homeserver')}/_matrix/client/v3/${path}`, {method, headers: {authorization: `Bearer ${token}`}, body: JSON.stringify(body)})).json() as Promise<Record<string, string>>
  const password = {type: 'm.login.password', identifier: {type: 'm.id.user', user: me}, password: PASSWORD}
  const phone = await matrix('POST', 'login', password)
  const addPusher = (app_id: string, pushkey: string, token?: string) => matrix('POST', 'pushers/set', {
    kind: 'http', app_id, pushkey, app_display_name: 'x', device_display_name: 'x', lang: 'en', append: false, data: {url: 'https://push.example/_matrix/push/v1/notify'},
  }, token)
  await addPusher('im.vector.app', 'element-key')
  await addPusher('dev.achat.web', 'phone-key', phone.access_token)
  expect(await chat.notifications.registeredKeys()).toEqual(['phone-key'])
  const {session} = await matrix('DELETE', `devices/${phone.device_id}`, {})
  await matrix('DELETE', `devices/${phone.device_id}`, {auth: {...password, session}})
  expect(await chat.notifications.registeredKeys()).toEqual([])
})
