// The identity of somebody verified changes at the very moment that something is sent. achat can't know yet, so only the engine can stop it.
import {expect, it} from 'vitest'
import {type Achat, soon} from './achat.ts'
import {isSend} from './network.ts'
import {encryption, PASSWORD, untilHeard, verify} from './shared.ts'
import {together} from './together.ts'

it('sends nothing to an identity that changed while it was being sent, also after a restart and in the room that takes its place, until somebody decides', async () => {
  const {start, got, phone, newRoom, alice, bob, friend, roomId} = await together()
  await verify(alice, bob)
  const him = bob.getUserId()!
  /** As the screen of a room does it. */
  const watch = ({chat}: Achat, ...rooms: string[]) => rooms.forEach(id => {
    chat.identities.watch(id)
    chat.messages(id)
  })
  const isHeldBack = ({chat}: Achat, id: string) => soon(() => expect(chat.identities.mayWrite(id)).toBe(false))
  const before = await start()
  await before.unlock()
  const {id: lake} = await newRoom('Lake house')
  await before.untilItHas(lake)
  watch(before, roomId, lake)
  await soon(() => expect(before.chat.identities.of(him)).toEqual({trust: 'verified', unconfirmed: []}))
  await before.say('to the Bob I know')
  await soon(() => expect(got('to the Bob I know')).toBe(1))

  const answer = Promise.withResolvers<void>()
  let asked = 0
  const sent: string[] = []
  phone.network.between = async (request, send) => {
    if (isSend(request)) sent.push(request.url)
    // Not one about herself, which can still come after she has unlocked.
    if (!request.url.includes('/keys/query') || !(await request.clone().text()).includes(him)) return send(request)
    asked++
    const answered = await send(request)
    await answer.promise
    return answered
  }
  await bob.getCrypto()!.bootstrapCrossSigning({
    setupNewCrossSigning: true,
    authUploadDeviceSigningKeys: async send => void await send({type: 'm.login.password', identifier: {type: 'm.id.user', user: friend}, password: PASSWORD}),
  })
  await untilHeard(alice, 'the engine to ask what changed', () => asked > 0, 30_000)
  await before.say('to whom?')
  await before.say('see you at the pier', lake)
  expect(before.chat.identities.mayWrite(roomId), 'achat can’t know it yet').toBe(true)
  answer.resolve()
  await isHeldBack(before, roomId)
  for (const [body, id] of [['to whom?', roomId], ['see you at the pier', lake]] as const) await soon(() => expect(before.find(body, id)?.status).toBe('waiting'))
  before.cutOff()

  const achat = await start()
  const {chat, find, say, untilItHas} = achat
  await untilItHas(lake)
  watch(achat, roomId, lake)
  await isHeldBack(achat, roomId)
  await soon(() => expect(find('to whom?')?.status).toBe('waiting'))

  const {room_id: pier} = await bob.createRoom({name: 'Lake house', invite: [alice.getUserId()!], initial_state: [encryption], creation_content: {predecessor: {room_id: lake, event_id: '$the-last-one'}}})
  await alice.joinRoom(pier)
  await alice.sendStateEvent(lake, 'm.room.tombstone' as never, {body: 'This room has been replaced', replacement_room: pier} as never, '')
  await untilItHas(pier)
  await soon(() => expect(chat.outbox.failed(lake)).toMatchObject([{body: 'see you at the pier', notSentBecause: 'Someone here has a new identity since you verified them'}]))
  await chat.outbox.drop(chat.outbox.failed(lake)[0]!)
  watch(achat, pier)
  await isHeldBack(achat, pier)
  await expect(say('see you at the pier', pier)).rejects.toThrow('nothing was sent')
  expect([sent, got('to whom?')]).toEqual([[], 0])

  await chat.identities.acceptChange(him)
  await soon(() => expect(chat.identities.mayWrite(pier)).toBe(true))
  await say('see you at the pier', pier)
  await soon(() => expect(got('see you at the pier', pier)).toBe(1))
  await achat.sent('to whom?') // by itself
  await say('good')
  await soon(() => expect(got('good')).toBe(1))
  expect([got('to whom?'), got('see you at the pier', lake)]).toEqual([1, 0])
})
