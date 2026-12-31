// Changes to a message that others don't have yet. The engine shows only the first of several that wait, and one that the server refuses for good.
// What the screen says of a refused one is in src/features/unsent.test.tsx.
import {expect, it} from 'vitest'
import {soon} from './achat.ts'
import {isSend, together} from './together.ts'

const dinner = async () => {
  const all = await together()
  const {start, bob, roomId, changedTo} = all
  const open = async () => {
    const achat = await start()
    const {chat, sent} = achat
    return {
      ...achat,
      edit: async (from: string, body: string) => {
        await chat.changes.edit(await sent(from), {body})
        await sent(body)
      },
      /** What was typed for the changes that the server refused. */
      refused: () => chat.outbox.failed(roomId).map(message => chat.outbox.refusedText(message)?.body),
    }
  }
  const bobHas = (body: string) => soon(() => expect(changedTo()).toEqual([body]))
  const said = (body: string) => soon(() => expect(bob.getRoom(roomId)!.getLiveTimeline().getEvents().some(event => event.getContent().body === body)).toBe(true))
  const achat = await open()
  await achat.say('dinner at 7')
  await achat.sent('dinner at 7')
  return {...all, achat, open, bobHas, said}
}

it('shows what was typed last, before and after it’s sent, and never anything older again', async () => {
  const {achat: {edit, find, chat, stop}, open, hold, bobHas, roomId} = await dinner()
  const letGo = hold(isSend)
  await edit('dinner at 7', 'dinner at 8')
  await edit('dinner at 8', 'dinner at **9**')
  expect(find('dinner at **9**')).toMatchObject({isChanging: true, content: {html: expect.stringContaining('<strong>9</strong>')}})
  await edit('dinner at **9**', 'dinner at 10')
  const shown = new Set<string>()
  chat.subscribe(() => chat.messages(roomId).filter(({mine}) => mine).forEach(({body}) => shown.add(body)))
  letGo()
  await bobHas('dinner at 10')
  await soon(() => expect(find('dinner at 10')?.isChanging).toBe(false))
  expect([...shown]).toEqual(['dinner at 10'])
  await stop()
  await (await open()).sent('dinner at 10')
})

it('gives way to a later change from another device, also when nobody was looking', async () => {
  const {achat: {edit, find, chat}, hold, bobHas, alice, roomId} = await dinner()
  const letGo = hold(isSend)
  await edit('dinner at 7', 'dinner at 8')
  const eventId = find('dinner at 8')!.eventId!
  letGo() // from here on nothing asks achat what's in the room
  await bobHas('dinner at 8')
  await alice.sendEvent(roomId, 'm.room.message' as never, {msgtype: 'm.text', body: '* dinner at 7', 'm.new_content': {msgtype: 'm.text', body: 'dinner at 7'}, 'm.relates_to': {rel_type: 'm.replace', event_id: eventId}} as never)
  await bobHas('dinner at 7')
  await soon(() => expect(chat.messages(roomId).find(message => message.eventId === eventId)?.body).toBe('dinner at 7'))
})
