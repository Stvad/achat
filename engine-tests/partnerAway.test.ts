// A chat with somebody who hasn't accepted it yet, or who has gone. The line that says so is in src/features/partnerAway.test.tsx.
import {expect, it, onTestFinished} from 'vitest'
import {people, soon} from './achat.ts'
import {eventsIn} from './shared.ts'

it('knows whether the other one has accepted, left or declined, and lets them read what was written before they came', async () => {
  const {bob, open} = await people()
  const him = bob.getUserId()!
  const {chat, untilItHas} = await open()
  const room = await chat.joining.direct(him)
  await untilItHas(room)
  await soon(() => expect(chat.room(room)!.personId).toBe(him))

  /** As the line has it: looked up again only when it's told to. */
  let [is, looks]: [string | undefined, number] = [undefined, 0]
  const look = async () => {
    const mine = ++looks
    const there = (await chat.people.inRoom(room)).find(({id}) => id === him)
    const now = there ? (there.invited ? 'invited' : 'there') : (await chat.people.former(room, him)) ? 'gone' : 'unknown'
    if (mine === looks) is = now
  }
  onTestFinished(chat.people.watch(room, () => void look()))
  await look()
  await soon(() => expect(is).toBe('invited'))
  await chat.sendText(room, {body: 'Hello'})
  await soon(() => expect(chat.messages(room).find(({body}) => body === 'Hello')?.status).toBe('sent'))
  await bob.joinRoom(room)
  await soon(() => expect(is).toBe('there'))
  await soon(async () => {
    await bob.scrollback(bob.getRoom(room)!)
    expect(eventsIn(bob, room).map(event => event.getContent().body)).toContain('Hello')
  })

  await bob.leave(room)
  await soon(() => expect(is).toBe('gone'))
  expect(await chat.joining.direct(him), 'he’s asked back into the same').toBe(room)
  await soon(() => expect(is).toBe('invited'))
  await soon(() => expect(bob.getRoom(room)!.getMyMembership()).toBe('invite'))
  await bob.leave(room)
  await soon(() => expect(is).toBe('gone'))
})
