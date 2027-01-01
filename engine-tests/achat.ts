// What the tests here share: people on a homeserver, and achat on a device of Alice's.
import {afterEach, beforeEach, expect, inject, onTestFinished, vi} from 'vitest'
import {homeserver} from './homeserver.ts'
import {encryption, PASSWORD, post, setUpPeople, untilHeard, untilKnowsDevice} from './shared.ts'
import {createDevice} from './world.ts'

/** What has run in this process, which goes on with one file after another. */
export const filesHere = new Set<string>()
/** Why an engine crashed, if one did. Then nothing comes any more, and whatever waits says so. */
let crashed = Promise.withResolvers<never>()
/** For each file, by `watched.ts`. Done here, it would be only for the first one in a process. */
export const watchEngines = () => {
  beforeEach(() => {
    crashed = Promise.withResolvers()
    crashed.promise.catch(() => {})
    vi.spyOn(console, 'error')
  })
  afterEach(() => {
    const said = vi.mocked(console.error)
    const refused = said.mock.calls.map(([text]) => String(text)).filter(text => text.startsWith('achat refused a sync'))
    said.mockRestore()
    expect(refused, 'the engine asks for something that has to be looked at (src/engine/onlineAsks.ts)').toEqual([])
  })
}

/** To see that something doesn't happen, or to make something slow. For what comes by itself there's `soon`. */
export const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms)) // eslint-disable-line tests/no-waiting -- see above

/** A request that waits for news ends after 30 seconds at the latest, also if the server forgot to answer it. */
const PATIENCE_MS = 35_000
/** Waits for what comes by itself, once the server and the engine are through with it. Most of it is there in a moment. After that it looks less
 *  and less often, because many checks ask the server. */
export const soon = async <T>(check: () => T | Promise<T>): Promise<T> => {
  const over = Promise.withResolvers<never>()
  let why: unknown = new Error('What it asked had no answer')
  const timer = setTimeout(() => over.reject(why), PATIENCE_MS)
  try {
    for (let wait = 10; ; wait = Math.min(100, wait * 1.5)) {
      const looked = await Promise.race([(async () => ({value: await check()}))().catch((error: unknown) => ({error})), over.promise, crashed.promise])
      if ('value' in looked) return looked.value
      why = looked.error
      await Promise.race([pause(wait), over.promise, crashed.promise])
    }
  } finally {
    clearTimeout(timer)
  }
}

/** What the homeserver itself takes for the login of a device that has another one (`runningOut.ts`). */
export const tokensOnServer = new WeakMap<object, string>()

/** A device of somebody's. */
export const deviceOf = (user: string) => {
  const phone = createDevice(inject('bundles'))
  /** achat, freshly started there. */
  const open = async () => {
    const {achat, run, close, skip} = phone.openPage()
    onTestFinished(close)
    const engine = achat.startEngine()
    engine.onCrash(why => crashed.reject(new Error(`The engine crashed: ${why}`)))
    let session = await engine.rpc.session.restore()
    if (!session) {
      await engine.rpc.auth.login({homeserver, identifier: {kind: 'user', user}, password: PASSWORD, device_display_name: 'achat'})
      session = await engine.rpc.session.restore()
    }
    const me = {engine, session: session!}
    const {homeserver: server, user_id: userId, device_id: deviceId} = me.session
    const chat = achat.createEngineChat(engine, {userId, deviceId})
    /** That's a moment after it has signed in, and sooner than anybody can type or tap. Before, not even its owner can verify this device, and others can't send
     *  it keys: it hands in its own ones first, and then those that others use up. */
    const untilServerKnowsIt = async () => {
      const token = tokensOnServer.get(phone) ?? await engine.rpc.session.accessToken()
      await soon(async () => {
        const {one_time_key_counts: counts} = await (await post(`${server}/_matrix/client/v3/keys/upload`, token)).json() as {one_time_key_counts: Record<string, number>}
        expect(counts.signed_curve25519, 'keys for others').toBeGreaterThan(0)
      })
    }
    return {
      me, engine, chat, recovery: achat.recovery, page: {achat, run}, skip, untilServerKnowsIt, untilItHears: phone.untilItHears,
      unlockWith: async (key: string) => {
        await untilServerKnowsIt()
        return achat.recovery.unlockWithRecoveryKey(me, key)
      },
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
/** achat, open on somebody's device. */
export type Started = Awaited<ReturnType<ReturnType<typeof deviceOf>['open']>>
/** Only what the first one sends after that is encrypted for the device of the second. Open that one after `untilItHears` of the first. */
export const untilItKnows = async ({engine}: Started, other: Started) => {
  const {user_id, device_id} = other.me.session
  await other.untilServerKnowsIt()
  await soon(async () => expect((await engine.rpc.encryption.userSecurity({user_id})).devices.map(device => device.device_id)).toContain(device_id))
}

/** Opens the room, and waits until it says that. */
export const reads = async ({chat, untilItHas}: Pick<Started, 'chat' | 'untilItHas'>, roomId: string, text: string) => {
  await untilItHas(roomId)
  await soon(() => expect(chat.messages(roomId).map(({body}) => body)).toContain(text))
}

let tests = 0
/** A name that nobody else on the server has. */
export const newName = () => `${process.pid}-${++tests}`
/** As in the browser scenarios: Alice with another device, Bob, and their encrypted room "Secret plans", where he has written "written before achat existed". */
export const people = async () => {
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
      const {user_id, device_id} = achat.me.session
      const untilKnownTo = async (client: typeof bob) => {
        await achat.untilServerKnowsIt()
        await untilKnowsDevice(client, user_id, device_id, 20_000) // four times that on GitHub, and still less than a test may take
      }
      return {
        ...achat,
        /** What he sends before that isn't encrypted for this device. */
        untilBobKnowsIt: () => untilKnownTo(bob),
        /** The same for Alice's other app. */
        untilHerOtherAppKnowsIt: () => untilKnownTo(alice),
        unlock: () => achat.unlockWith(all.recoveryKey),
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
export type Phone = ReturnType<typeof createDevice>
export type Achat = Awaited<ReturnType<Awaited<ReturnType<typeof people>>['open']>>
