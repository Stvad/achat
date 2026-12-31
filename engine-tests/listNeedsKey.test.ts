// The encrypted lists in the account's data, on a device that gets the key only later (src/chat/sealedList.ts).
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'

it('shows reminders from another device as soon as the recovery key is entered', async () => {
  const {roomId, open, another} = await people()
  const first = await open()
  await Promise.all([first.untilItHas(roomId), first.unlock()])
  const written = () => first.chat.messages(roomId).find(({body}) => body === 'written before achat existed')
  await soon(() => expect(written()?.eventId).toBeTruthy())
  await first.chat.reminders.set(written()!, 1000)

  const second = another()
  const {chat, me, unlock, untilItHas} = await second.open()
  await untilItHas(roomId)
  expect(chat.reminders.list()).toBeNull()
  expect(await me.engine.rpc.account.sealedData({event_type: 'dev.achat.reminders'}), 'a missing key is an answer, and no failure').toMatchObject({state: 'locked'})
  await unlock()
  await soon(() => expect(chat.reminders.list()?.map(({text}) => text)).toEqual(['written before achat existed']))
})
