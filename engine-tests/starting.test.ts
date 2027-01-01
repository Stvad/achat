import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'

it('reads and writes encrypted messages, and still has them after a start without a connection', async () => {
  const {bob, roomId, open, phone} = await people()
  const {chat, untilBobKnowsIt, stop} = await open()
  const said = (of = chat) => of.messages(roomId).map(({body}) => body)
  await soon(() => expect(chat.rooms().map(({name}) => name)).toContain('Secret plans'))
  await untilBobKnowsIt()
  await bob.sendTextMessage(roomId, 'hello from Bob')
  await soon(() => expect(said()).toContain('hello from Bob'))
  await chat.sendText(roomId, {body: 'and hello from achat'})
  await soon(() => expect(bob.getRoom(roomId)!.getLiveTimeline().getEvents().map(event => event.getContent().body)).toContain('and hello from achat'))
  await stop()
  phone.network.setOnline(false)
  const again = await open()
  await soon(() => expect(said(again.chat)).toEqual(expect.arrayContaining(['hello from Bob', 'and hello from achat'])))
})
// Only for trying.
