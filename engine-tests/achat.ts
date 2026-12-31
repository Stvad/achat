// What the tests here share: people on a homeserver of their own, and achat on a device of Alice's.
import {inject, onTestFinished, vi} from 'vitest'
import {PASSWORD, setUpPeople, untilHeard} from './shared.ts'
import {createDevice} from './world.ts'

/** Something that comes by itself, once the server and the engine are through with it. */
export const soon = <T>(check: () => T | Promise<T>) => vi.waitFor(check, {timeout: 15_000, interval: 20})

let tests = 0
/** As in the browser scenarios: Alice with another device, Bob, and their encrypted room "Secret plans", where he has written "written before achat existed". */
export const people = async () => {
  const [homeserver, bundles] = [inject('homeserver'), inject('bundles')]
  const all = await setUpPeople(homeserver, `${process.pid}-${++tests}`)
  onTestFinished(() => {
    all.alice.stopClient()
    all.bob.stopClient()
  })
  const phone = createDevice(bundles)
  /** achat, freshly started on this device. */
  const open = async () => {
    const page = phone.openPage()
    const engine = page.startEngine()
    engine.onCrash(why => { throw new Error(`The engine crashed: ${why}`) })
    onTestFinished(page.close)
    let session = await engine.rpc.session.restore()
    if (!session) {
      await engine.rpc.auth.login({homeserver, identifier: {kind: 'user', user: all.me}, password: PASSWORD, device_display_name: 'achat'})
      session = await engine.rpc.session.restore()
    }
    const chat = page.createEngineChat(engine, {userId: session!.user_id, deviceId: session!.device_id})
    const me = {engine, session: session!}
    return {...page, engine, chat, deviceId: me.session.device_id,
      /** Until the engine has heard of a room. Only then can somebody open it. */
      has: (roomId: string) => soon(() => { if (!chat.room(roomId)) throw new Error('The room isn’t in the list') }),
      /** What Bob sends before that isn't encrypted for this device. */
      isKnownToBob: () => untilHeard(all.bob, 'Bob’s app to hear of this device', async () => (await all.bob.getCrypto()!.getUserDeviceInfo([me.session.user_id])).get(me.session.user_id)?.has(me.session.device_id)),
      unlock: () => page.recovery.unlockWithRecoveryKey(me, all.recoveryKey),
      /** As when somebody closes it, and everything gets saved. */
      stop: async () => {
        chat.dispose()
        await engine.stop()
        page.close()
      }}
  }
  return {...all, homeserver, phone, open}
}
