// Being reminded of a message: that the server can read nothing of it, and that all of a person's devices have it. What's kept of a message is in src/chat/reminders.test.ts,
// how it looks in src/features/reminders/reminders.test.tsx, and what our server is told in worker/reminderPush.test.ts.
import {expect, it} from 'vitest'
import {people, soon, type Started} from './achat.ts'
import {PASSWORD} from './shared.ts'

const HOUR = 3_600_000
const WORDS = 'can you bring the tickets?'
const seen = ({chat}: Started) => chat.reminders.list()?.map(({at, eventId, text}) => ({at, eventId, text}))

it('is saved only once the server can’t read it, and is there after a restart and on another device, where it can be moved and removed', async () => {
  const {alice, bob, homeserver, roomId: room, open, another} = await people()
  const onServer = async () => {
    const answer = await fetch(`${homeserver}/_matrix/client/v3/user/${encodeURIComponent(alice.getUserId()!)}/account_data/dev.achat.reminders`, {headers: {authorization: `Bearer ${alice.getAccessToken()}`}})
    return answer.ok ? answer.text() : answer.status
  }
  const phone = await open()
  await Promise.all([phone.untilItHas(room), phone.untilBobKnowsIt()])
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
  await tablet.unlock()
  await soon(() => expect(seen(tablet)).toEqual([{at, eventId, text: WORDS}]))
  const [{id}] = tablet.chat.reminders.list()!
  await tablet.chat.reminders.move(id, at + HOUR)
  await soon(() => expect(seen(again)).toEqual([{at: at + HOUR, eventId, text: WORDS}]))
  await again.chat.reminders.remove(id)
  await soon(() => expect(seen(tablet)).toEqual([]))
})

it('knows which of her devices are to be woken: not those of other apps, nor one that was signed out from elsewhere', async () => {
  const {alice, me, open, another} = await people()
  const [{chat}, phone] = await Promise.all([open(), another().open()])
  await alice.setPusher({kind: 'http', app_id: 'im.vector.app', pushkey: 'element-key', app_display_name: 'x', device_display_name: 'x', lang: 'en', append: false, data: {url: 'https://push.example/_matrix/push/v1/notify'}})
  await phone.chat.notifications.register({endpoint: 'https://push.example/phone', key: 'phone-key', auth: 'x', contents: false})
  expect((await alice.getPushers()).pushers.map(({pushkey}) => pushkey).toSorted()).toEqual(['element-key', 'phone-key'])
  expect(await chat.notifications.registeredKeys()).toEqual(['phone-key'])
  await alice.deleteDevice(phone.me.session.device_id, {type: 'm.login.password', identifier: {type: 'm.id.user', user: me}, password: PASSWORD})
  expect(await chat.notifications.registeredKeys()).toEqual([])
})
