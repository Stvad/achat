// A thread whose messages are stored for a list that isn't. An engine that achat had until December 2026 left that behind when a key arrived late, and opening the
// thread crashed it from then on. Here the test takes the list away itself (engine/patches/matrix-rust-sdk/0002-forget-messages-without-a-chunk.patch).
import {expect, it} from 'vitest'
import {type Achat, people, soon} from './achat.ts'
import {answerOf} from './databases.ts'
import {eventsIn, plainText, sendInThread} from './shared.ts'

/** Gives how many entries it was. */
const takeListAway = async (databases: IDBFactory, threadId: string) => {
  const inBytes = String([...new TextEncoder().encode(threadId)]) // as the keys have it
  let taken = 0
  for (const {name} of await databases.databases()) {
    const database = await answerOf(databases.open(name!))
    if (database.objectStoreNames.contains('linked_chunks')) {
      const lists = database.transaction('linked_chunks', 'readwrite').objectStore('linked_chunks')
      for (const key of await answerOf(lists.getAllKeys())) {
        if (!String(key).includes(inBytes)) continue
        await answerOf(lists.delete(key))
        taken++
      }
    }
    database.close()
  }
  return taken
}

it('opens again, also without a connection, with every answer and what wasn’t sent yet, and goes on', async () => {
  const {bob, roomId, phone, open, newRoom} = await people()
  const other = await newRoom('Other room')
  const before = await open()
  await Promise.all([before.untilItHas(roomId), before.untilBobKnowsIt()])
  const {event_id: root} = await bob.sendTextMessage(roomId, 'what is this about?')
  await sendInThread(bob, roomId, root, 'the first answer')
  await sendInThread(bob, roomId, root, 'the second answer')
  const inThread = ({chat}: Achat) => chat.threads.in(roomId, root)
  const says = (achat: Achat) => inThread(achat).messages(roomId).map(({body}) => body)
  await soon(() => expect(says(before)).toEqual(['what is this about?', 'the first answer', 'the second answer']))

  // It never gets to the server before achat ends.
  phone.network.between = async (request, send) => /\/send\//.test(request.url) ? new Promise(() => {}) : send(request)
  void inThread(before).sendText(roomId, {body: 'on its way'}).catch(() => {})
  await soon(() => expect(says(before)).toContain('on its way'))
  before.cutOff()
  phone.network.between = null
  expect(await takeListAway(phone.databases, root), 'or this tests nothing').toBeGreaterThan(0)
  await sendInThread(bob, roomId, root, 'the third answer')

  phone.network.setOnline(false)
  const after = await open()
  await after.untilItHas(roomId)
  await soon(() => expect(says(after)).toContain('on its way'))
  phone.network.setOnline(true)
  await soon(async () => {
    await inThread(after).history.loadOlder(roomId) // as the screen does where the beginning isn't there
    expect(says(after).toSorted()).toEqual(['on its way', 'the first answer', 'the second answer', 'the third answer', 'what is this about?'])
  })
  const arrived = () => new Set(eventsIn(bob, roomId).filter(event => event.getContent().body === 'on its way').map(event => event.getId())).size
  await soon(() => expect(arrived()).toBeGreaterThan(0))
  await sendInThread(bob, roomId, root, 'the fourth answer')
  await soon(() => expect(says(after)).toContain('the fourth answer'))
  await plainText(bob, other.id, 'said elsewhere')
  await soon(() => expect(after.chat.room(other.id)?.preview).toContain('said elsewhere'))
  expect(arrived(), 'only once').toBe(1)
})
