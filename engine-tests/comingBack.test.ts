// A room that missed more than one sync brings: where the unread part begins, that nothing of it is left out, and how far the server hears that it was read. Where the
// view then stands is in src/app/opening.test.tsx and src/app/unseen.test.tsx, the same for threads in missedReplies.test.ts.
import {expect, it} from 'vitest'
import {type Achat, people, soon} from './achat.ts'
import {hold} from './network.ts'
import {inTens, plainText, receiptsIn} from './shared.ts'

/** A sync brings 20. */
const MISSED = 30

const start = async () => {
  const all = await people()
  const {alice, bob, open, homeserver} = all
  const {room_id: room} = await alice.createRoom({name: 'Lake house', invite: [bob.getUserId()!]})
  await bob.joinRoom(room)
  const say = async (body: string) => (await (await plainText(bob, room, body)).json() as {event_id: string}).event_id
  const said = ({chat}: Achat) => chat.messages(room).map(({body}) => body)
  /** Gives the ids in the server's order. Of those in the middle, nobody knows it before. */
  const sayMuch = async () => {
    const first = await say('missed, the first')
    await inTens(MISSED - 2, i => say(`missed ${i}.`))
    const last = await say('missed, the last')
    const {chunk} = await (await fetch(`${homeserver}/_matrix/client/v3/rooms/${room}/messages?dir=b&limit=${MISSED}`, {headers: {Authorization: `Bearer ${bob.getAccessToken()}`}})).json() as {chunk: {event_id: string}[]}
    const ids = chunk.map(({event_id}) => event_id).toReversed()
    expect([ids[0], ids.at(-1)]).toEqual([first, last])
    return ids
  }
  const before = await say('from before')
  const achat = await open()
  await achat.untilItHas(room)
  await soon(() => expect(said(achat)).toContain('from before'))
  await achat.chat.reading.markRead(room)
  await soon(async () => expect([achat.chat.live(), achat.chat.reading.missed(room), await achat.chat.reading.firstUnread(room)]).toEqual([true, null, null]))
  const idsIn = ({chat}: Achat) => chat.messages(room).flatMap(({eventId}) => eventId ?? [])
  /** What the server tells others. */
  const readTo = async () => Object.entries(await receiptsIn(bob, room)).filter(([, kinds]) => kinds['m.read']?.[alice.getUserId()!]).map(([id]) => id)
  return {...all, room, say, said, sayMuch, before, achat, idsIn, readTo}
}

it('an open room says that it missed something, where that begins, and has all of it once and in order', async () => {
  const {phone, room, said, sayMuch, before, achat, idsIn} = await start()
  phone.network.setOnline(false)
  await soon(() => expect(achat.chat.live()).toBe(false))
  const missed = achat.chat.reading.missed(room)
  const ids = await sayMuch()
  const letGo = hold(phone, ({url}) => url.includes('/messages?'))
  phone.network.setOnline(true)
  await soon(() => expect(said(achat)).toContain('missed, the last'))
  expect(said(achat), 'nothing was left out, so this tests nothing').not.toContain('missed, the first')
  let first: string | null | undefined
  const asked = achat.chat.reading.firstUnread(room).then(id => { first = id })
  await letGo.asked
  expect(first, 'it can’t know yet').toBeUndefined()
  letGo()
  await asked
  expect(first).toBe(ids[0])
  expect(await missed).toBe(true)
  await soon(() => expect(idsIn(achat).slice(-MISSED - 1)).toEqual([before, ...ids]))
})

it('says so as well when more comes at once than one answer brings, although the connection was there all the time', async () => {
  const {phone, room, say, sayMuch, achat, said} = await start()
  const {chat} = achat
  const letGo = hold(phone, ({url}) => new URL(url).pathname.endsWith('/sync'))
  const first = await say('ends the request that waits for news')
  await letGo.asked
  await sayMuch()
  const seen: boolean[] = []
  chat.subscribe(() => seen.push(chat.live() && chat.history.isBehind(room) && chat.reading.missed(room) !== null))
  letGo()
  await soon(() => expect(said(achat)).toContain('missed, the last'))
  await soon(() => expect(seen, 'an open chat asks again what was missed').toContain(true))
  await soon(async () => expect(await chat.reading.firstUnread(room)).toBe(first))
  await soon(() => expect(said(achat)).toContain('missed, the first'))
})

it('the same when achat was closed meanwhile: it shows what’s stored, and says that something may be missing until the news is in', async () => {
  const {phone, room, open, said, sayMuch, before, achat, idsIn} = await start()
  await achat.stop()
  const ids = await sayMuch()
  const letGo = hold(phone, ({url}) => new URL(url).pathname.endsWith('/sync'))
  const again = await open()
  await again.untilItHas(room)
  await soon(() => expect(said(again)).toEqual(['from before']))
  const missed = again.chat.reading.missed(room)
  expect([missed, again.chat.live()], 'or nobody would look again once it’s there').toEqual([expect.any(Promise), false])
  expect(await again.chat.reading.firstUnread(room), 'of what’s stored').toBeNull()
  letGo()
  expect(await missed).toBe(true)
  expect(await again.chat.reading.firstUnread(room)).toBe(ids[0])
  await soon(() => expect(idsIn(again).slice(-MISSED - 1)).toEqual([before, ...ids]))
})

it('tells the server of no more than was read, so that the rest is new on every device, and goes by what another one has read', async () => {
  const {room, say, said, achat, another, readTo, before} = await start()
  await soon(async () => expect(await readTo()).toEqual([before]))
  const tablet = await another().open()
  await tablet.untilItHas(room)
  const ids: string[] = []
  for (const body of ['one', 'two', 'three', 'four']) ids.push(await say(body))
  const both = [achat, tablet]
  const firstUnread = () => Promise.all(both.map(({chat}) => chat.reading.firstUnread(room)))
  const counts = () => both.map(({chat}) => chat.room(room)!.unread)
  await soon(async () => {
    for (const each of both) expect(said(each)).toContain('four')
    expect([await firstUnread(), counts()]).toEqual([[ids[0], ids[0]], [4, 4]])
  })
  // As the screen does it when somebody has jumped past the third, which mentions them, and is at the end.
  await achat.chat.reading.markRead(room, achat.chat.messages(room).find(({eventId}) => eventId === ids[1]))
  await soon(async () => expect([await readTo(), await firstUnread(), counts()]).toEqual([[ids[1]], [ids[2], ids[2]], [2, 2]]))
  const position = await achat.chat.reading.position(room)
  await tablet.chat.reading.markRead(room) // as it does at the end
  await soon(async () => expect([await readTo(), await firstUnread(), counts()]).toEqual([[ids[3]], [null, null], [0, 0]]))
  expect(await achat.chat.reading.position(room), 'by which an open chat hears of it').not.toBe(position)
})
