// Changes to a message that others don't have yet. The engine shows only the first of several that wait, and one that the server refuses for good.
// What the screen says of a refused one is in src/features/unsent.test.tsx.
import {expect, it} from 'vitest'
import {soon} from './achat.ts'
import {isSend, refusal} from './network.ts'
import {together} from './together.ts'

/** Answers the sends for which `answer` gives something, by their number. All else goes to the server. */
const answerSends = (answer: (count: number) => Response | null) => {
  let count = 0
  return Object.assign(async (request: Request, send: (request: Request) => Promise<Response>) => (isSend(request) && answer(++count)) || send(request), {count: () => count})
}

const dinner = async () => {
  const all = await together()
  const {start, got, roomId, changedTo} = all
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
  const said = (body: string) => soon(() => expect(got(body)).toBe(1))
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
  const look = () => chat.messages(roomId).filter(({mine}) => mine).forEach(({body}) => shown.add(body))
  chat.subscribe(look)
  letGo()
  await bobHas('dinner at 10')
  await soon(() => {
    look() // the chat tells of changes only now and then
    expect(find('dinner at 10')?.isChanging).toBe(false)
  })
  expect([...shown]).toEqual(['dinner at 10'])
  await stop()
  await (await open()).sent('dinner at 10')
})

it('gives way to a later change from another device, also when nobody was looking', async () => {
  const {achat: {edit, find, chat, untilHerOtherAppKnowsIt}, hold, bobHas, alice, roomId} = await dinner()
  await untilHerOtherAppKnowsIt()
  const letGo = hold(isSend)
  await edit('dinner at 7', 'dinner at 8')
  const eventId = find('dinner at 8')!.eventId!
  letGo() // from here on nothing asks achat what's in the room
  await bobHas('dinner at 8')
  await alice.sendEvent(roomId, 'm.room.message' as never, {msgtype: 'm.text', body: '* dinner at 7', 'm.new_content': {msgtype: 'm.text', body: 'dinner at 7'}, 'm.relates_to': {rel_type: 'm.replace', event_id: eventId}} as never)
  await bobHas('dinner at 7')
  await soon(() => expect(chat.messages(roomId).find(message => message.eventId === eventId)?.body).toBe('dinner at 7'))
})

it('takes a refused change back, keeps its words also after a restart, and sends them once somebody goes on with them', async () => {
  const {achat, open, refuse, bobHas, roomId} = await dinner()
  refuse(isSend, 1)
  await achat.edit('dinner at 7', 'dinner at 8')
  await soon(() => expect(achat.refused()).toEqual(['dinner at 8']))
  await achat.sent('dinner at 7')
  await achat.stop()

  const {chat, refused, sent, edit, find} = await open()
  await sent('dinner at 7')
  expect([refused(), find('dinner at 8')]).toEqual([['dinner at 8'], undefined])
  const [change] = chat.outbox.failed(roomId)
  expect(chat.outbox.canRetry(change!), 'it could go over something newer').toBe(false)
  await chat.outbox.drop(change!)
  expect(refused()).toEqual([])
  await edit('dinner at 7', 'dinner at 8 sharp')
  await bobHas('dinner at 8 sharp')
})

it('says nothing of a refused change that a newer one has replaced', async () => {
  const {achat, open, hold, bobHas} = await dinner()
  const puts = answerSends(count => (count === 1 ? refusal(403, 'M_BAD_JSON') : null))
  const letGo = hold(isSend, puts)
  await achat.edit('dinner at 7', 'dinner at 8')
  await achat.edit('dinner at 8', 'dinner at 9')
  expect(achat.find('dinner at 9')?.isChanging).toBe(true)
  letGo()
  await bobHas('dinner at 9')
  await soon(() => expect(achat.find('dinner at 9')?.isChanging).toBe(false)) // or the engine sends it again
  await achat.stop()
  const {sent, refused} = await open()
  await sent('dinner at 9')
  expect([refused(), puts.count()]).toEqual([[], 2])
})

// After any refusal but a 403 the engine sends nothing more in this room, until it has let go of what was refused.
it('goes on with what’s written after a refused change, also if that was refused only after a restart', async () => {
  const {achat, open, refuse, hold, phone, said, bobHas, roomId} = await dinner()
  refuse(isSend, 1, 400, 'M_BAD_JSON')
  await achat.edit('dinner at 7', 'dinner at 8')
  await soon(() => expect(achat.refused()).toEqual(['dinner at 8']))
  await achat.say('see you there')
  await said('see you there')
  await achat.chat.outbox.drop(achat.chat.outbox.failed(roomId)[0]!)

  hold(isSend) // one is on its way and one waits when achat ends
  await achat.edit('dinner at 7', 'dinner at 9')
  await achat.edit('dinner at 9', 'dinner at 10')
  achat.cutOff()
  phone.network.between = answerSends(count => (count === 2 ? refusal(400, 'M_BAD_JSON') : null))
  const {chat, refused, sent, say, stop} = await open()
  await soon(() => expect(refused()).toEqual(['dinner at 10']))
  await sent('dinner at 9')
  await bobHas('dinner at 9')
  await say('bring a jacket')
  await said('bring a jacket')
  await chat.outbox.drop(chat.outbox.failed(roomId)[0]!)
  await stop()
  const last = await open()
  await last.sent('dinner at 9')
  expect(last.refused()).toEqual([])
})

// The engine doesn't say so by itself, and sends nothing more in the room. After half a minute with a connection achat asks it.
it('hears of a refusal also if achat ended just then', async () => {
  const {achat, open, hold, phone, said, changedTo} = await dinner()
  const puts = answerSends(() => refusal(400, 'M_BAD_JSON'))
  const until = (wanted: string) => new Promise<void>(resolve => { achat.engine.onEditNews(({fate}) => { if (fate === wanted) resolve() }) })
  const [goesOut, isRefused] = [until('sending'), until('refused')]
  const letGo = hold(isSend, puts)
  await achat.edit('dinner at 7', 'dinner at 8')
  await goesOut
  achat.chat.dispose() // from here on the chat hears nothing
  letGo()
  await isRefused
  await achat.engine.stop()
  achat.cutOff()

  phone.network.between = async (request, send) => (isSend(request) && (await request.clone().text()).includes('m.replace') ? puts(request, send) : send(request))
  const {engine, refused, sent, say, skip} = await open()
  const answered = new Promise<void>(resolve => { engine.onRoomsAnswered(is => { if (is) resolve() }) })
  await sent('dinner at 8')
  await answered
  expect(refused(), 'nothing says so').toEqual([])
  skip(30_000)
  await soon(() => expect(refused()).toEqual(['dinner at 8']))
  await sent('dinner at 7')
  await say('and a torch')
  await said('and a torch')
  expect([puts.count(), changedTo()], 'it isn’t sent again for that').toEqual([1, []])
})
