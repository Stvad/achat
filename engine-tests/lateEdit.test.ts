import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'

it('shows an edit of a pinned message also when its key comes after it', async () => {
  const {alice, bob, open, newRoom, phone} = await people()
  const {id: room, say} = await newRoom('The hut')
  const keys = Promise.withResolvers<void>()
  let [kept, isHeld] = [0, false]
  phone.network.between = async (request, send) => {
    const isKeys = request.url.includes('/sync') && (await request.clone().text()).includes('"encryption"')
    const answer = await send(request)
    if (!isKeys) return answer
    const text = await answer.text()
    if (isHeld && text.includes('m.room.encrypted')) { kept++; await keys.promise }
    return new Response(text, {status: answer.status, headers: answer.headers})
  }
  const achat = await open()
  await achat.untilItHas(room)
  await achat.untilBobKnowsIt()
  const address = await say('Shore Lane 4')
  for (let i = 0; i < 30; i++) await say(`filler ${i}`)
  await alice.sendStateEvent(room, 'm.room.pinned_events' as never, {pinned: [address]} as never, '')
  const {chat, engine} = achat
  chat.messages(room) // it's open
  chat.pins.watch(room)
  await soon(() => expect(chat.messages(room).map(({body}) => body)).toContain('filler 29'))
  expect(chat.messages(room).map(({body}) => body)).not.toContain('Shore Lane 4')
  const says = () => {
    const list = chat.pins.list(room)
    if (list?.some(({state}) => state === 'unknown')) void chat.replies.load({roomId: room, replyTo: null, linked: list})
    return list?.map(({text}) => text)
  }
  await soon(() => expect(says()).toEqual(['Shore Lane 4']))
  await bob.getCrypto()!.forceDiscardSession(room)
  isHeld = true
  engine.onEvent(event => { if (process.env.SHOW && isHeld && !['inbox_changed', 'notification'].includes(event.type)) console.error('EVENT', JSON.stringify(event).slice(0, 700)) })
  await say('* Shore Lane 5', {'m.new_content': {msgtype: 'm.text', body: 'Shore Lane 5'}, 'm.relates_to': {rel_type: 'm.replace', event_id: address}})
  await soon(() => expect(kept).toBe(1))
  await new Promise(resolve => setTimeout(resolve, 1500))
  console.error('NOW THE KEY')
  keys.resolve()
  await soon(() => expect(says()).toEqual(['Shore Lane 5']))
})
