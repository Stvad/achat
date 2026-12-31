// What the list of rooms goes by, as the real engine counts it. How the list shows that is in src/app/RoomList.test.tsx, and in which order in arrangeRooms.test.ts.
import type {MatrixClient} from 'matrix-js-sdk'
import {expect, it} from 'vitest'
// @ts-expect-error A script without types.
import * as fixture from '../scripts/browser/fixture.mjs'
import {type Achat, people, soon} from './achat.ts'
import {encryption, plainText} from './shared.ts'

const {untilKnowsDevice} = fixture as {untilKnowsDevice(client: MatrixClient, id: string, deviceId: string): Promise<void>}

const roomBy = async (bob: MatrixClient, alice: MatrixClient, options: object) => {
  const {room_id: id} = await bob.createRoom({invite: [alice.getUserId()!], ...options})
  await alice.joinRoom(id)
  return id
}
/** What's new there. */
const newIn = ({chat}: Achat, id: string) => {
  const {unread, mentions, quietNews, markedUnread, preview} = chat.room(id)!
  return {unread, mentions, quietNews, markedUnread, preview}
}

it('tells a mention from other messages, in encrypted rooms too, and what makes no noise from what does', async () => {
  const {alice, bob, open} = await people()
  const picture = 'mxc://localhost/lake'
  const lake = await roomBy(bob, alice, {name: 'Lake house', initial_state: [encryption, {type: 'm.room.avatar', state_key: '', content: {url: picture}}]})
  const news = await roomBy(bob, alice, {name: 'Bulletin'})
  const attic = await roomBy(bob, alice, {name: 'Attic'})
  await alice.http.authedRequest('PUT' as never, `/pushrules/global/room/${encodeURIComponent(attic)}`, undefined, {actions: []}) // as “Mentions” is set in other apps
  const achat = await open()
  await Promise.all([...[lake, news, attic].map(achat.untilItHas), achat.untilBobKnowsIt()])

  await soon(() => expect([achat.chat.room(lake), achat.chat.room(news)]).toMatchObject([{picture, direct: false}, {picture: null}]))

  await plainText(bob, news, 'just so you know')
  await bob.sendMessage(lake, {msgtype: 'm.text', body: `${alice.getUserId()} are you coming?`, 'm.mentions': {user_ids: [alice.getUserId()]}} as never)
  await soon(() => {
    expect(newIn(achat, news)).toMatchObject({unread: 1, mentions: 0, preview: expect.stringContaining('just so you know')})
    expect(newIn(achat, lake)).toMatchObject({unread: 1, mentions: 1, preview: expect.stringContaining('are you coming')})
  })

  await soon(() => expect(achat.chat.room(attic)!.notify).toBe('mentions'))
  await plainText(bob, attic, 'nobody needs this')
  await soon(() => expect(newIn(achat, attic)).toMatchObject({unread: 0, quietNews: true}))
  await achat.chat.marks.notify(news, 'none')
  await soon(() => expect(achat.chat.room(news)!.notify).toBe('none'))
  await plainText(bob, news, 'more news')
  await soon(() => expect(newIn(achat, news)).toMatchObject({unread: 0, quietNews: true, preview: expect.stringContaining('more news')}))
})

it('doesn’t take what an extension answers by itself for reading, also after a restart, but what somebody writes', async () => {
  const {alice, bob, open} = await people()
  const direct = await roomBy(bob, alice, {is_direct: true, preset: 'trusted_private_chat', initial_state: [encryption]})
  await alice.setAccountData('m.direct' as never, {[bob.getUserId()!]: [direct]} as never)
  let achat = await open()
  // Her other app answers here, too, and what it sends before it knows this device can't be read on it.
  await Promise.all([achat.untilItHas(direct), achat.untilBobKnowsIt(), untilKnowsDevice(alice, alice.getUserId()!, achat.me.session.device_id)])
  await soon(() => expect(achat.chat.room(direct)).toMatchObject({direct: true, personId: bob.getUserId()}))
  const isNew = (unread: number, preview: string) => soon(() => expect(newIn(achat, direct)).toMatchObject({unread, preview: expect.stringContaining(preview)}))

  await bob.sendTextMessage(direct, 'please call me')
  await isNew(1, 'please call me')
  const {event_id: away} = await alice.sendMessage(direct, {msgtype: 'm.notice', body: 'I’m away', 'dev.achat.by_extension': {name: 'Away'}} as never)
  await bob.sendTextMessage(direct, 'or write')
  await isNew(2, 'or write')
  await achat.stop()
  achat = await open()
  await achat.untilItHas(direct)
  await isNew(2, 'or write')
  await bob.redactEvent(direct, away)
  await bob.sendTextMessage(direct, 'fine, then')
  await isNew(3, 'fine, then')
  await alice.sendTextMessage(direct, 'I will')
  await isNew(0, 'I will')
})

it('keeps rooms on top, apart or marked for all of this person’s devices, also if the news of it comes before the server’s answer', async () => {
  const {alice, bob, open, phone} = await people()
  const books = await roomBy(bob, alice, {name: 'Book club'})
  const held = Promise.withResolvers<void>()
  phone.network.between = async (request, send) => {
    const answer = await send(request)
    if (request.url.includes('m.favourite')) await held.promise
    return answer
  }
  const {chat, untilItHas} = await open()
  await untilItHas(books)
  const marks = () => {
    const {favourite, lowPriority, markedUnread} = chat.room(books)!
    return {favourite, lowPriority, markedUnread}
  }
  const tags = async () => Object.keys((await alice.getRoomTags(books) as {tags: object}).tags)

  const setting = chat.marks.favourite(books, true)
  await soon(() => expect(marks().favourite).toBe(true))
  expect(await tags()).toEqual(['m.favourite'])
  held.resolve()
  await setting
  await chat.marks.unread(books)
  await soon(() => expect(marks()).toEqual({favourite: true, lowPriority: false, markedUnread: true}))
  await chat.marks.lowPriority(books, true)
  await soon(async () => expect(await tags()).toEqual(['m.lowpriority']))
  await soon(() => expect(marks()).toMatchObject({favourite: false, lowPriority: true}))
})
