// A message that came before its key, and syncs that fail just while the engine looks for that.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {refusal} from './network.ts'

it('goes on getting messages when syncing failed while the engine was looking for a key', async () => {
  const {phone: {network}, open, bob, roomId, newRoom} = await people()
  const {chat, untilItHas, untilBobKnowsIt, unlock} = await open()
  const later = await newRoom('Later')
  await Promise.all([untilItHas(roomId), untilItHas(later.id), untilBobKnowsIt(), unlock()])

  const [reads, mayLook, looks, fails] = [Promise.withResolvers<void>(), Promise.withResolvers<void>(), Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  let state: 'works' | 'fails' | 'fails once more' | 'works again' = 'works'
  let checks = 0
  network.between = async (request, send) => {
    const {pathname, searchParams} = new URL(request.url)
    if (pathname.includes('/context/')) { // what the engine reads before it looks for the key
      reads.resolve()
      await mayLook.promise
    }
    // It asks this after each failure, and only until the answer to this it looks for the key by itself. By then achat holds syncs for keys back.
    if (pathname.endsWith('/versions') && state === 'fails' && ++checks > 5) {
      mayLook.resolve()
      await Promise.race([looks.promise, new Promise(resolve => setTimeout(resolve, 1000))]) // if it can't, that's what the rest is about
      state = 'fails once more'
    }
    if (!pathname.endsWith('/sync')) return send(request)
    const isForRooms = (await request.clone().json() as {conn_id: string}).conn_id === 'room-list'
    if (!isForRooms && Number(searchParams.get('timeout')) < 30_000) looks.resolve()
    if (state === 'works') return Promise.race([send(request), fails.promise.then(() => refusal(502, 'M_UNKNOWN'))])
    if (state === 'works again') return send(request)
    if (isForRooms && state === 'fails once more') state = 'works again'
    return refusal(502, 'M_UNKNOWN')
  }
  const real = bob.getRoom(roomId)!.getLiveTimeline().getEvents().findLast(event => event.isEncrypted())!.getWireContent()
  await bob.sendEvent(roomId, 'm.room.encrypted' as never, {...real, session_id: 'A'.repeat(43)} as never)
  await reads.promise
  state = 'fails'
  fails.resolve()
  await soon(() => expect(state).toBe('works again'))

  await later.say('can you hear me?')
  await soon(() => expect(chat.messages(later.id).map(({body}) => body)).toContain('can you hear me?'))
})
