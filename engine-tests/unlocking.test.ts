// Entering the recovery key, on a connection where things take a while.
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'

it('is unlocked also if the recovery key was entered before the server knew this device, and so are its messages', async () => {
  const {roomId, open, phone} = await people()
  phone.network.between = async (request, send) => {
    if (request.url.endsWith('/keys/upload')) await new Promise(resolve => setTimeout(resolve, 2000)) // eslint-disable-line tests/no-waiting -- a slow connection
    return send(request)
  }
  const {chat, me, unlock, untilItHas} = await open()
  expect(await unlock()).toBe('opened')
  await soon(async () => expect(await me.engine.rpc.encryption.status()).toMatchObject({verification: 'verified', recovery: 'enabled'}))
  await untilItHas(roomId)
  await soon(() => expect(chat.messages(roomId).map(({body}) => body)).toContain('written before achat existed'))
})
