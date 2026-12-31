// That achat knows the devices of others, whatever is slow at that moment.
import {expect, it} from 'vitest'
import {type Achat, people, soon} from './achat.ts'
import {device} from './shared.ts'

const asksAbout = async (request: Request, id: string) => request.url.endsWith('/keys/query') && id in (await request.clone().json() as {device_keys: object}).device_keys
const knows = async ({engine}: Achat, id: string, deviceId: string | null) =>
  expect((await engine.rpc.encryption.userSecurity({user_id: id})).devices.map(({device_id}) => device_id)).toContain(deviceId)

it('still knows a device that somebody added once an earlier question about them is answered', async () => {
  const {bob, friend, homeserver, roomId, open, phone} = await people()
  const id = bob.getUserId()!
  const achat = await open()
  await achat.unlock()
  await achat.untilItHas(roomId)
  await soon(() => knows(achat, id, bob.getDeviceId()))
  const [isHeld, released] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  let held = 0
  phone.network.between = async (request, send) => {
    const isLook = await asksAbout(request, id)
    const answer = await send(request)
    if (!isLook || held++) return answer
    await answer.clone().text() // it's from now
    isHeld.resolve()
    await released.promise
    return answer
  }
  // It asks the server about him, then for the room's keys. What comes after that needs an upload, which isn't possible here.
  achat.engine.rpc.encryption.shareHistory({room_id: roomId, user_id: id}).catch(() => {})
  await isHeld.promise
  const other = await device(homeserver, friend)
  other.stopClient()
  await soon(() => knows(achat, id, other.getDeviceId()))
  const wentOn = new Promise<void>(resolve => {
    phone.network.between = (request, send) => {
      if (request.url.includes('/room_keys/keys/')) resolve()
      return send(request)
    }
  })
  released.resolve()
  await wentOn
  await knows(achat, id, other.getDeviceId())
})
