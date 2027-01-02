// The login runs out every few minutes on matrix.org, and the engine has to go on with the next one. If it took a failure for a refusal, this device would be signed
// out. In which order achat and its service worker renew it is in scripts/login-orders.fuzz.test.mjs.
import {expect, it} from 'vitest'
import {pause, soon} from './achat.ts'
import {withTokens} from './runningOut.ts'

it('renews a login that has run out, and goes on with that one after a restart', async () => {
  const {start, bob, roomId, server, untilRenewed} = await withTokens()
  const before = await start()
  await bob.sendTextMessage(roomId, 'before it ran out')
  await before.sent('before it ran out')
  expect(server.renewals).toBe(0)
  server.expireAll()
  await before.say('after it ran out')
  await before.sent('after it ran out')
  expect(server.renewals).toBe(1)
  await before.stop()

  const achat = await start()
  await bob.sendTextMessage(roomId, 'after a restart')
  await achat.sent('after a restart')
  expect(server.renewals, 'the one it had is still good').toBe(1)
  server.expireAll()
  await bob.sendTextMessage(roomId, 'once more')
  await achat.say('I hear you')
  await Promise.all([achat.sent('once more'), achat.sent('I hear you'), untilRenewed(2)])
  expect([server.renewals, server.refusals]).toEqual([2, 0])
})

it('waits for a renewal that takes long, and then sends and has what was written meanwhile', async () => {
  const {start, got, bob, roomId, server, untilRenewed} = await withTokens()
  const {say, sent, me} = await start()
  await bob.sendTextMessage(roomId, 'before it ran out')
  await sent('before it ran out')
  const late = Promise.withResolvers<void>()
  server.hold = late.promise
  server.expireAll()
  await say('written meanwhile')
  await bob.getCrypto()!.forceDiscardSession(roomId) // so that it needs a new key, too
  await bob.sendTextMessage(roomId, 'with a new key')
  await untilRenewed(1)
  await pause(1500)
  expect(got('written meanwhile')).toBe(0)
  late.resolve()
  await Promise.all([sent('written meanwhile'), sent('with a new key')])
  await soon(() => expect(got('written meanwhile')).toBe(1))
  expect([server.renewals, server.refusals]).toEqual([1, 0])
  expect(await me.engine.rpc.session.restore()).toMatchObject({device_id: me.session.device_id})
})

it.each(['is lost on the way', 'comes after achat was ended'])('keeps its login when the answer with the next one %s', async how => {
  const {start, got, bob, roomId, server, untilRenewed} = await withTokens()
  const before = await start()
  await bob.sendTextMessage(roomId, 'before it ran out')
  await before.sent('before it ran out')
  const isLost = how === 'is lost on the way'
  server.loseNext = isLost
  if (!isLost) server.hold = new Promise(() => {})
  server.expireAll()
  await before.say('written meanwhile')
  await untilRenewed(1)
  let achat = before
  if (!isLost) {
    before.cutOff()
    server.hold = null
    achat = await start()
  }
  await bob.sendTextMessage(roomId, 'and you?')
  await Promise.all([achat.sent('written meanwhile'), achat.sent('and you?')])
  await soon(() => expect(got('written meanwhile')).toBe(1))
  expect([server.renewals, server.refusals], 'renewed once more with the one from before').toEqual([2, 0])
  expect(achat.me.session.device_id).toBe(before.me.session.device_id)
})

// A service worker that was ended, or an achat that was closed, can have asked for a renewal that reaches the server late. That ends the login which came after it, as
// long as nobody has used that. Then the one before works again (public/sw/login.js).
it.each([['', 0], [', also if the login server is busy just then', 1]])('goes on with the login from before if a renewal that came late has ended the one it has just got%s', async (_, busy) => {
  const {start, got, bob, roomId, server, kept, renewLate, untilRenewed} = await withTokens()
  const {say, sent, me} = await start()
  await bob.sendTextMessage(roomId, 'before it ran out')
  await sent('before it ran out')
  const had = await kept()
  const answer = Promise.withResolvers<void>()
  server.hold = answer.promise
  server.expireAll()
  await say('written meanwhile')
  await untilRenewed(1)
  const ended = server.newest
  void renewLate(had)
  await untilRenewed(2)
  if (busy) server.busyFor = refresh => refresh !== ended && !server.busy
  server.hold = null
  answer.resolve()
  await bob.getCrypto()!.forceDiscardSession(roomId) // so that it needs a new key, too
  await bob.sendTextMessage(roomId, 'and you?')
  await Promise.all([sent('written meanwhile'), sent('and you?')])
  await soon(() => expect(got('written meanwhile')).toBe(1))
  await soon(async () => expect(await kept(), 'the one in use is on the device').toBe(server.newest))
  expect([server.renewals, server.refusals > 0, server.busy]).toEqual([3, true, busy])
  expect(await me.engine.rpc.session.restore()).toMatchObject({device_id: me.session.device_id})
})

it('goes on with the login from before also if achat was ended before it used the one that it had just saved', async () => {
  const {start, got, bob, roomId, server, kept, renewLate, untilRenewed} = await withTokens()
  const before = await start()
  await bob.sendTextMessage(roomId, 'before it ran out')
  await before.sent('before it ran out')
  const had = await kept()
  server.anyHeld = new Promise(() => {})
  server.expireAll()
  await before.say('written meanwhile')
  await untilRenewed(1)
  await soon(async () => expect(await kept()).toBe(server.newest))
  before.cutOff()
  void renewLate(had)
  await untilRenewed(2)
  server.anyHeld = null
  const achat = await start()
  await bob.getCrypto()!.forceDiscardSession(roomId) // so that it needs a new key, too
  await bob.sendTextMessage(roomId, 'and you?')
  await Promise.all([achat.sent('written meanwhile'), achat.sent('and you?')])
  await soon(() => expect(got('written meanwhile')).toBe(1))
  await soon(async () => expect(await kept(), 'the one in use is on the device').toBe(server.newest))
  expect([server.renewals, server.refusals]).toEqual([3, 1])
  expect(achat.me.session.device_id).toBe(before.me.session.device_id)
})
