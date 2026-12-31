// Places on the wire, and live ones. How they look, and how achat finds where somebody is, is in src/features/places/places.test.tsx.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {refusing} from './refusing.ts'

const BEACON_INFO = 'org.matrix.msc3672.beacon_info'

it('sends one encrypted, as other apps read it, tries a refused one again, and reads what Element sends', async () => {
  const {bob, roomId, open, phone} = await people()
  let isRefusing = false
  phone.network.between = async (request, send) => (isRefusing && request.method === 'PUT' && /\/send\//.test(request.url) ? refusing(request, 403, {errcode: 'M_FORBIDDEN', error: 'Not allowed'}) : send(request))
  const {chat, untilItHas, untilBobKnowsIt} = await open()
  await Promise.all([untilItHas(roomId), untilBobKnowsIt()])
  chat.messages(roomId)
  const arrived = () => bob.getRoom(roomId)!.getLiveTimeline().getEvents().filter(event => event.getContent().msgtype === 'm.location')
  const here = {latitude: 37.8199, longitude: -122.4783, accuracy: 12}

  await chat.places.send(roomId, {place: here})
  await soon(() => expect(arrived().map(event => [event.getWireType(), event.getContent().geo_uri])).toEqual([['m.room.encrypted', 'geo:37.81990,-122.47830;u=12']]))

  isRefusing = true
  await chat.places.send(roomId, {place: here}).catch(() => {})
  await soon(() => expect(chat.outbox.failed(roomId)).toHaveLength(1))
  isRefusing = false
  await chat.outbox.retry(chat.outbox.failed(roomId)[0])
  await soon(() => expect([arrived().length, chat.outbox.failed(roomId).length]).toEqual([2, 0]))

  const uri = 'geo:51.5007,-0.1246;u=35' // as Element Web has it (makeLocationContent in matrix-js-sdk)
  await bob.sendEvent(roomId, 'm.room.message' as never, {
    msgtype: 'm.location', body: `Location was shared at ${uri}`, geo_uri: uri, 'org.matrix.msc3488.location': {uri}, 'org.matrix.msc3488.asset': {type: 'm.pin'}, 'org.matrix.msc3488.ts': Date.now(),
  } as never)
  await soon(() => expect(chat.places.of(chat.messages(roomId).at(-1)!)?.place).toMatchObject({latitude: 51.5007, longitude: -0.1246, accuracy: 35}))
})

it('follows a live one until it ends', async () => {
  const {alice, bob, open} = await people()
  const {room_id: room} = await alice.createRoom({name: 'On the way', invite: [bob.getUserId()!], power_level_content_override: {events: {[BEACON_INFO]: 0}}})
  await bob.joinRoom(room)
  const {chat, untilItHas} = await open()
  await untilItHas(room)
  const live = () => chat.messages(room).map(message => chat.places.of(message)).findLast(Boolean)
  const started = Date.now()
  const info = {live: true, timeout: 3_600_000, 'org.matrix.msc3488.ts': started, 'org.matrix.msc3488.asset': {type: 'm.self'}}
  const say = (content: object) => bob.sendStateEvent(room, BEACON_INFO as never, content as never, bob.getUserId()!)
  const {event_id: beacon} = await say(info)
  await soon(() => expect(live()).toMatchObject({place: null, live: {ended: false, until: started + 3_600_000}}))
  for (const [i, [latitude, longitude]] of [[48.8584, 2.2945], [48.8606, 2.3376]].entries()) {
    await bob.sendEvent(room, 'org.matrix.msc3672.beacon' as never, {
      'm.relates_to': {rel_type: 'm.reference', event_id: beacon}, 'org.matrix.msc3488.location': {uri: `geo:${latitude},${longitude};u=5`}, 'org.matrix.msc3488.ts': started + 1000 * (i + 1),
    } as never)
    await soon(() => expect(live()?.place).toMatchObject({latitude, longitude}))
  }
  await say({...info, live: false})
  await soon(() => expect(live()?.live?.ended).toBe(true))
})
