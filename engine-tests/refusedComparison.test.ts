// A comparison of emoji that doesn't end well, with the real engine on both devices: whoever asked gets no key and no signature. What each screen says is in
// src/features/devices, and all the ways it can go in src/chat/verification.test.ts.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {post} from './shared.ts'

it('gives a device no key and no signature that was declined, showed other emoji or was called off', async () => {
  const {alice, homeserver, open, another, phone} = await people()
  const id = alice.getUserId()!
  const holder = await open()
  await holder.unlock()
  alice.stopClient() // her other app would hear each request, too, and call off two that are open at once
  const asking = await another().open()
  const {chat: fresh, me: {session: {device_id: newcomer}}} = asking
  await Promise.all([holder, asking].map(({untilBobKnowsIt}) => untilBobKnowsIt()))

  const keys: string[] = []
  phone.network.between = async (request, send) => {
    // Secrets go encrypted from device to device, and nobody writes a message meanwhile.
    if (/\/sendToDevice\/m\.room\.encrypted\//.test(request.url) && (await request.clone().text()).includes(newcomer)) keys.push(request.url)
    return send(request)
  }
  const isSigned = async () => {
    const {device_keys: devices} = await (await post(`${homeserver}/_matrix/client/v3/keys/query`, alice.getAccessToken(), {device_keys: {[id]: []}})).json() as {device_keys: Record<string, Record<string, {signatures: Record<string, object>}>>}
    return Object.keys(devices[id]![newcomer]!.signatures[id]!).length > 1 // the first is its own
  }
  const gotNothing = async (how: string, hears: object) => {
    await soon(() => expect(fresh.verification.current(), how).toMatchObject(hears))
    expect([keys, await isSigned()], how).toEqual([[], false])
    for (const {verification} of [fresh, holder.chat]) verification.stop() // as when somebody closes what it says
  }
  /** It asks the holder, once it knows that it has no keys. */
  const join = async () => {
    await soon(() => expect(fresh.verification.canJoin()).toBe(true))
    await fresh.verification.join()
    await isAsked()
  }
  const isAsked = () => soon(() => expect(holder.chat.verification.asked()).not.toBeNull())
  const compare = async () => {
    await join()
    await holder.chat.verification.start(newcomer)
    await soon(() => expect([holder.chat, fresh].map(({verification}) => verification.current()?.step)).toEqual(['compare', 'compare']))
  }

  await join()
  holder.chat.verification.decline()
  await gotNothing('declined', {step: 'waiting', asked: false})

  await compare()
  await holder.chat.verification.differ()
  await gotNothing('other emoji', {step: 'ended', why: 'different'})

  await compare()
  await fresh.verification.match()
  holder.chat.verification.stop()
  await gotNothing('called off after the other side said that they match', {step: 'ended'})

  await compare()
  expect([keys, await isSigned()], 'nor later').toEqual([[], false])
  await Promise.all([fresh, holder.chat].map(({verification}) => verification.match()))
  await soon(() => expect([holder.chat, fresh].map(({verification}) => verification.current()?.step)).toEqual(['done', 'done']))
  await soon(async () => expect([keys.length > 0, await isSigned()], 'or this looks in the wrong places').toEqual([true, true]))
})
