// What the tests here share: people on a homeserver, and achat on a device of Alice's.
import {beforeEach, inject, onTestFinished, vi} from 'vitest'
import {encryption, PASSWORD, setUpPeople, untilHeard} from './shared.ts'
import {createDevice} from './world.ts'

/** Why an engine crashed, if one did. Then nothing comes any more, and whatever waits says so. */
let crashed = Promise.withResolvers<never>()
beforeEach(() => {
  crashed = Promise.withResolvers()
  crashed.promise.catch(() => {})
})

/** Waits for what comes by itself, once the server and the engine are through with it. */
export const soon = <T>(check: () => T | Promise<T>): Promise<T> => Promise.race([vi.waitFor(check, {timeout: 30_000, interval: 20}), crashed.promise])

/** A device of somebody's. */
export const deviceOf = (user: string) => {
  const [homeserver, bundles] = [inject('homeserver'), inject('bundles')]
  const phone = createDevice(bundles)
  /** achat, freshly started there. */
  const open = async () => {
    const {achat, close} = phone.openPage()
    onTestFinished(close)
    const engine = achat.startEngine()
    engine.onCrash(why => crashed.reject(new Error(`The engine crashed: ${why}`)))
    let session = await engine.rpc.session.restore()
    if (!session) {
      await engine.rpc.auth.login({homeserver, identifier: {kind: 'user', user}, password: PASSWORD, device_display_name: 'achat'})
      session = await engine.rpc.session.restore()
    }
    const me = {engine, session: session!}
    const chat = achat.createEngineChat(engine, {userId: me.session.user_id, deviceId: me.session.device_id})
    return {
      me, engine, chat, recovery: achat.recovery,
      /** Only then can somebody open it. */
      untilItHas: (roomId: string) => soon(() => { if (!chat.room(roomId)) throw new Error('The room isn’t in the list') }),
      /** As when somebody closes it, and everything gets saved. */
      stop: async () => {
        chat.dispose()
        await engine.stop()
        close()
      },
      /** As when the system ends it, in the middle of anything. */
      cutOff: close,
    }
  }
  return {phone, open}
}

let tests = 0
/** A name that nobody else on the server has. */
export const newName = () => `${process.pid}-${++tests}`
/** As in the browser scenarios: Alice with another device, Bob, and their encrypted room "Secret plans", where he has written "written before achat existed". */
export const people = async () => {
  const homeserver = inject('homeserver')
  const all = await setUpPeople(homeserver, newName())
  const {alice, bob} = all
  onTestFinished(() => {
    alice.stopClient()
    bob.stopClient()
  })
  /** Another device of Alice's. */
  const another = () => {
    const {phone, open: start} = deviceOf(all.me)
    const open = async () => {
      const achat = await start()
      const {me} = achat
      return {
        ...achat,
        /** What he sends before that isn't encrypted for this device. */
        untilBobKnowsIt: () => untilHeard(bob, 'Bob’s app to hear of this device', async () => (await bob.getCrypto()!.getUserDeviceInfo([me.session.user_id])).get(me.session.user_id)?.has(me.session.device_id)),
        unlock: () => achat.recovery.unlockWithRecoveryKey(me, all.recoveryKey),
      }
    }
    return {phone, open}
  }
  const {phone, open} = another()
  /** Another encrypted room of theirs, where Bob can write at once. */
  const newRoom = async (name: string) => {
    const {room_id: id} = await alice.createRoom({name, invite: [bob.getUserId()!], initial_state: [encryption]})
    await bob.joinRoom(id)
    await untilHeard(bob, 'Bob to know that it’s encrypted', () => bob.getCrypto()!.isEncryptionEnabledInRoom(id))
    /** What Bob writes there. Gives the event's id. */
    const say = async (body: string, more: object = {}) => (await bob.sendEvent(id, 'm.room.message' as never, {msgtype: 'm.text', body, ...more} as never)).event_id
    return {id, say}
  }
  return {...all, homeserver, phone, open, another, newRoom}
}
export type Achat = Awaited<ReturnType<Awaited<ReturnType<typeof people>>['open']>>
