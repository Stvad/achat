// What an open search goes by to look again, while its words stay the same (src/features/searchMessages.tsx).
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'

it('finds messages although the worker with the index didn’t load at first', async () => {
  const {bob, roomId, phone, open} = await people()
  phone.searchWorkers.failing = 1
  const {chat, untilBobKnowsIt} = await open()
  await untilBobKnowsIt()
  await bob.sendTextMessage(roomId, 'We take the canoe')
  await soon(async () => expect((await chat.search.messages('canoe', {roomId})).found.map(({body}) => body)).toEqual(['We take the canoe']))
  expect(phone.searchWorkers.failing).toBe(0)
})

it('says when a search may find something else, also when there are as many messages as before', async () => {
  const {bob, roomId, open} = await people()
  const {chat, untilBobKnowsIt} = await open()
  await untilBobKnowsIt()
  const found = async (words: string) => (await chat.search.messages(words, {roomId})).found.map(({body}) => body)
  /** As an open search does: it looks once, and again only when it's told to. */
  const keepLooking = (words: string) => {
    let [seen, now]: [number | undefined, string[] | null] = [undefined, null]
    const look = () => {
      const changes = chat.search.index()?.changes
      if (changes === seen) return
      seen = changes
      void found(words).then(bodies => { now = bodies })
    }
    look()
    chat.subscribe(look)
    return () => now
  }
  chat.search.index()
  const {event_id: canoe} = await bob.sendTextMessage(roomId, 'We take the canoe')
  await soon(async () => expect(await found('canoe')).toEqual(['We take the canoe']))
  await soon(() => expect(chat.search.index()?.reach).toBe('everything'))

  const [kayak, boat] = [keepLooking('kayak'), keepLooking('boat')]
  await soon(() => expect([kayak(), boat()], 'neither is there yet').toEqual([[], []]))
  await bob.redactEvent(roomId, canoe)
  const {event_id: id} = await bob.sendTextMessage(roomId, 'We take the kayak')
  await soon(() => expect(kayak(), 'one was deleted, one came').toEqual(['We take the kayak']))

  await bob.sendMessage(roomId, {msgtype: 'm.text', body: '* We take the boat', 'm.new_content': {msgtype: 'm.text', body: 'We take the boat'}, 'm.relates_to': {rel_type: 'm.replace', event_id: id}} as never)
  await soon(() => expect([kayak(), boat()], 'it was edited').toEqual([[], ['We take the boat']]))

  await bob.sendTextMessage(roomId, 'We take the train home')
  await soon(async () => expect(await found('the trai')).toEqual(['We take the train home']))
  expect(await found('the boa'), 'the last word may be half written').toEqual(['We take the boat'])
  expect(await found('train boa'), 'no message has both').toEqual([])
})
