// A message whose key isn't there, and syncs that fail just while the engine looks for it.
import {expect, it} from 'vitest'
import {people, reads, soon} from './achat.ts'
import {hold, refusal} from './network.ts'

it.each(['is refused, too', 'gets no answer'])('goes on getting messages when syncing failed while the engine was looking for a key, and that %s', async outcome => {
  const {phone, open, bob, roomId, newRoom} = await people()
  const achat = await open()
  const later = await newRoom('Later')
  await Promise.all([achat.untilItHas(roomId), achat.untilItHas(later.id), achat.untilBobKnowsIt(), achat.unlock()])

  const [looks, fails] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  let state: 'works' | 'fails' | 'fails once more' | 'works again' = 'works'
  let checks = 0
  // What the engine reads before it looks for the key.
  const mayLook = hold(phone, ({url}) => url.includes('/context/'), {rule: async (request, send) => {
    const {pathname, searchParams} = new URL(request.url)
    // It asks this after each failure. Only until that's answered does it look for the key itself. After five, achat holds back syncs for keys. The look
    // can ask the same, and has to get an answer.
    if (pathname.endsWith('/versions') && state === 'fails' && ++checks === 6) {
      mayLook()
      await looks.promise
      state = 'fails once more'
    }
    if (!pathname.endsWith('/sync')) return send(request)
    const isForRooms = (await request.clone().json() as {conn_id: string}).conn_id === 'room-list'
    if (!isForRooms && Number(searchParams.get('timeout')) < 30_000) {
      looks.resolve()
      if (outcome === 'gets no answer') await new Promise(() => {})
    }
    if (state === 'works') return Promise.race([send(request), fails.promise.then(() => refusal(502, 'M_UNKNOWN'))])
    if (state === 'works again') return send(request)
    if (isForRooms && state === 'fails once more') state = 'works again'
    return refusal(502, 'M_UNKNOWN')
  }})
  const real = bob.getRoom(roomId)!.getLiveTimeline().getEvents().findLast(event => event.isEncrypted())!.getWireContent()
  await bob.sendEvent(roomId, 'm.room.encrypted' as never, {...real, session_id: 'A'.repeat(43)} as never)
  await mayLook.asked
  state = 'fails'
  fails.resolve()
  await soon(() => expect(state).toBe('works again'))

  await later.say('can you hear me?')
  await reads(achat, later.id, 'can you hear me?')
})
