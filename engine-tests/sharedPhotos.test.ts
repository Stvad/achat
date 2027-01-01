// All photos of a chat, as the engine has them from the server. What achat makes of them is in src/chat/shared.test.ts and src/features/shared.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {inTens, plainText} from './shared.ts'

it('lists all photos of a chat, page by page, and not one that was deleted', async () => {
  const MANY = 30 // more than the first sync brings
  const {alice, bob, open} = await people()
  const {room_id: room} = await bob.createRoom({name: 'Lake', invite: [alice.getUserId()!]})
  await alice.joinRoom(room)
  const photo = (n: number) => plainText(bob, room, `lake ${n}.png`, {msgtype: 'm.image', url: 'mxc://localhost/none', info: {w: 4, h: 3, mimetype: 'image/png'}})
  const {event_id: regretted} = await (await photo(0)).json() as {event_id: string}
  await bob.redactEvent(room, regretted)
  await inTens(MANY, i => photo(i + 1))
  const {chat, engine, untilItHas} = await open()
  await untilItHas(room)
  await chat.history.loadOlder(room) // by itself the engine reads on only after some seconds
  const all = Array.from({length: MANY}, (_, i) => `lake ${i + 1}.png`).sort()
  await soon(async () => {
    const {items, more} = await chat.shared.list(room, 'photos', 100)
    expect([items.map(({body}) => body).sort(), more]).toEqual([all, false])
  })

  // It gives 200 at most, and then achat goes on from what it says.
  const pages: number[] = []
  const found = new Set<string>()
  let from: string | null = null
  do {
    const page: {items: {event_id: string}[]; next_batch: string | null} = await engine.rpc.rooms.attachments({room_id: room, kind: 'media', limit: 12, from})
    pages.push(page.items.length)
    page.items.forEach(({event_id: id}) => found.add(id))
    from = page.next_batch
  } while (from !== null && pages.length < 10)
  expect([found.size, pages.slice(0, 2)]).toEqual([MANY, [12, 12]])
})
