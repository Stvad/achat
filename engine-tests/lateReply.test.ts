// A reply in a thread whose key comes late. The engine doesn't say that it's in a thread until then.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {hold} from './network.ts'
import {receiptsIn} from './shared.ts'

it('counts a reply that can’t be read yet in its thread and not in the room, and it stays new once its key has come, until somebody opens the thread', async () => {
  const {alice, bob, open, phone, newRoom} = await people()
  const {id: room, say} = await newRoom('Workshop')
  let achat = await open()
  await Promise.all([achat.untilItHas(room), achat.untilBobKnowsIt(), achat.unlock()])
  const inRoom = () => achat.chat.messages(room).map(({kind, body}) => (kind === 'undecryptable' ? kind : body))
  const thread = () => achat.chat.threads.in(room, root)
  const news = () => [achat.chat.threads.unread(room, root), achat.chat.threads.mayBeFewer(room, root)]
  const root = await say('who brings what?')
  await soon(() => expect(inRoom()).toEqual(['who brings what?']))
  await achat.chat.reading.markRead(room)

  const asked: string[] = []
  const bodies = new WeakMap<Request, string>()
  /** What brings keys: the engine's own sync for them, and the key backup. */
  const bringsKeys = (request: Request) => request.url.includes('/room_keys/keys') || (request.url.includes('/sync?') && bodies.get(request)!.includes('"conn_id":"encryption"'))
  const letGo = hold(phone, bringsKeys, {rule: async (request, send) => {
    bodies.set(request, await request.clone().text())
    if (request.url.includes('/event/')) asked.push(decodeURIComponent(request.url))
    return send(request)
  }})
  // Ends the one that waits at the server.
  phone.network.setOnline(false)
  phone.network.setOnline(true)
  await bob.getCrypto()!.forceDiscardSession(room)
  const {event_id: reply} = await bob.sendEvent(room, 'm.room.message' as never, {msgtype: 'm.text', body: 'I bring the salad', 'm.relates_to': {rel_type: 'm.thread', event_id: root}} as never)
  await soon(() => expect(inRoom()).toEqual(['who brings what?', 'undecryptable']))
  /** As its screen does, which asks again when the server doesn't say in time where a message belongs. */
  const readRoom = () => soon(() => achat.chat.reading.markRead(room))
  await readRoom()
  await soon(() => expect([inRoom(), achat.chat.threads.settled()]).toEqual([['who brings what?'], true]))
  const isAskedFor = () => asked.filter(url => url.endsWith(reply)).length
  const askedByThen = isAskedFor()
  expect(await receiptsIn(alice, room), 'nobody has read it in the room').not.toHaveProperty([reply])
  expect(news(), 'and maybe not one to count, because a program could have said it in passing').toEqual([1, true])
  const aside = await say('and who drives?')
  await soon(() => expect(achat.chat.messages(room)).toHaveLength(2))
  await readRoom()
  await soon(async () => expect(await receiptsIn(alice, room)).toHaveProperty([aside]))
  expect(await receiptsIn(alice, room), 'what would have been read by mistake has been by then').not.toHaveProperty([reply])
  await soon(() => expect(achat.chat.threads.settled()).toBe(true))
  expect(news()).toEqual([1, true])

  letGo()
  await soon(() => expect([inRoom(), news()]).toEqual([['who brings what?', 'and who drives?'], [1, false]]))
  await soon(() => expect(achat.chat.messages(room)[0]!.thread!.last?.words).toBe('I bring the salad'))
  achat.cutOff()
  achat = await open()
  await achat.untilItHas(room)
  await soon(() => expect([inRoom(), news()]).toEqual([['who brings what?', 'and who drives?'], [1, false]]))
  await soon(() => expect(thread().messages(room).map(({body}) => body)).toEqual(['who brings what?', 'I bring the salad']))
  await thread().reading.markRead(room, thread().messages(room).at(-1))
  await soon(() => expect(news()).toEqual([0, false]))
  await soon(async () => expect((await receiptsIn(alice, room))[reply]?.['m.read']?.[alice.getUserId()!]?.thread_id).toBe(root))
  expect(isAskedFor(), `once that's known, the server isn't asked again: ${asked}`).toBe(askedByThen)
})
