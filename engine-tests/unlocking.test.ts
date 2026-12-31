// Entering the recovery key, on a connection where things take a while.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'

it('opens the messages at once with a recovery key that was entered before the server knew this device, and is unlocked once it does', async () => {
  const {roomId, open, phone} = await people()
  const itsKeys = Promise.withResolvers<void>()
  phone.network.between = async (request, send) => {
    if (request.url.endsWith('/keys/upload')) await itsKeys.promise
    return send(request)
  }
  const {chat, me, unlock, untilItHas} = await open()
  const status = () => me.engine.rpc.encryption.status()
  const unlocked = unlock()
  await untilItHas(roomId)
  await soon(() => expect(chat.messages(roomId).map(({body}) => body)).toContain('written before achat existed'))
  expect(await status()).toMatchObject({verification: 'unverified'}) // or this tests nothing
  itsKeys.resolve()
  expect(await unlocked).toBe('opened')
  await soon(async () => expect(await status()).toMatchObject({verification: 'verified', recovery: 'enabled'}))
})
