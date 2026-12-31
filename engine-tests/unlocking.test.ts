// Entering the recovery key, on a connection where things take a while.
import {expect, it} from 'vitest'
import {people, reads, soon} from './achat.ts'
import {holdBack} from './network.ts'

it('opens the messages at once with a recovery key that was entered before the server knew this device, and is unlocked once it does', async () => {
  const {roomId, recoveryKey, open, phone} = await people()
  const {release} = holdBack(phone, ({url}) => url.endsWith('/keys/upload'))
  const {chat, me, recovery, untilItHas} = await open()
  const status = () => me.engine.rpc.encryption.status()
  const unlocked = recovery.unlockWithRecoveryKey(me, recoveryKey) // not `unlock`, which waits for the server
  await reads({chat, untilItHas}, roomId, 'written before achat existed')
  expect(await status()).toMatchObject({verification: 'unverified'}) // or this tests nothing
  release()
  expect(await unlocked).toBe('opened')
  await soon(async () => expect(await status()).toMatchObject({verification: 'verified', recovery: 'enabled'}))
})
