// On a new device, search reads the history while the keys are still coming. What it can read then, the engine's own store may still have encrypted.
import {expect, it, onTestFinished} from 'vitest'
import {people, soon} from './achat.ts'
import {keysInBackup} from './shared.ts'

/** A table of one of the engine's databases, for a look at it, or to keep the engine from it. */
const openTable = async (databases: IDBFactory, database: RegExp, name: string) => {
  const {name: found} = (await databases.databases()).find(({name}) => database.test(name!))!
  const opened = await new Promise<IDBDatabase>((resolve, reject) => {
    const opening = databases.open(found!)
    opening.onsuccess = () => resolve(opening.result)
    opening.onerror = () => reject(opening.error!)
  })
  onTestFinished(() => opened.close())
  const count = (store = opened.transaction(name).objectStore(name)) => new Promise<number>((resolve, reject) => {
    const counting = store.count()
    counting.onsuccess = () => resolve(counting.result)
    counting.onerror = () => reject(counting.error!)
  })
  return {
    count: () => count(),
    /** Whoever wants something from it waits until it's let go. */
    hold: async () => {
      const store = opened.transaction(name, 'readwrite').objectStore(name)
      let isHeld = true
      const askOn = () => { if (isHeld) store.count().onsuccess = askOn } // a transaction ends once nothing more is asked of it
      await count(store)
      askOn()
      const letGo = () => { isHeld = false }
      onTestFinished(letGo)
      return letGo
    },
  }
}

it('finds an edited message by its new words, although search read it while the engine’s store still had it encrypted', async () => {
  const {alice, bob, roomId, open, phone} = await people()
  const {event_id: edited} = await bob.sendTextMessage(roomId, 'We meet at noon')
  await bob.sendMessage(roomId, {msgtype: 'm.text', body: '* We meet at the jetty', 'm.new_content': {msgtype: 'm.text', body: 'We meet at the jetty'}, 'm.relates_to': {rel_type: 'm.replace', event_id: edited}} as never)
  for (let n = 0; n < 28; n++) await bob.sendTextMessage(roomId, `kayak ${n}`) // search reads only what didn't come with the sync
  await keysInBackup(alice, 1)
  const [asked, hasKey] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  let letGo: (() => void) | undefined
  phone.network.between = async (request, send) => {
    const url = decodeURIComponent(request.url)
    const answer = await send(request)
    // To replace what it has stored by what the key opens, the engine needs the names of a room's members. To read for the search, it doesn't.
    if (url.includes('/room_keys/keys/')) letGo ??= await names.hold()
    if (url.includes('/messages') && url.includes('not_types')) { // only the search asks like that
      asked.resolve()
      await hasKey.promise
    }
    return answer
  }
  const {chat, engine, unlock, untilItHas} = await open()
  const names = await openTable(phone.databases, /^achat-account-[^:]+$/, 'profiles')
  const keys = await openTable(phone.databases, /::matrix-sdk-crypto$/, 'inbound_group_sessions3')
  await untilItHas(roomId)
  await chat.history.loadOlder(roomId)
  await asked.promise
  expect(await keys.count()).toBe(0)
  await unlock()
  await soon(async () => expect(await keys.count()).toBe(1))
  hasKey.resolve()
  await soon(async () => expect(await engine.rpc.search.coverage(), 'search has read everything').toMatchObject({rooms_pending: 0}))
  expect(new Set(chat.messages(roomId).map(({kind}) => kind)), 'the store had it all encrypted until then, or this tests nothing').toEqual(new Set(['undecryptable']))
  letGo!()
  // Not before: with a result comes the name of who wrote it.
  await soon(async () => expect((await chat.search.messages('meet')).found.map(({body}) => body)).toEqual(['We meet at the jetty']))
})
