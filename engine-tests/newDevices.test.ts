// That achat knows the devices of others, whatever is slow at that moment.
import {expect, it} from 'vitest'
import {type Achat, pause, people, type Phone, soon} from './achat.ts'
import {refusal} from './network.ts'
import {device} from './shared.ts'

const OF_KEYS = 'encryption'
/** Which of the engine's two connections for news this is, and whether it goes on from a position. Null if it's something else. */
const newsIn = async (request: Request) => {
  if (request.method !== 'POST' || !request.url.includes('/sync?')) return null
  const {conn_id: connection} = await request.clone().json() as {conn_id: string}
  return {connection, isFirst: !new URL(request.url).searchParams.has('pos')}
}
const asksAbout = async (request: Request, id: string) => request.url.endsWith('/keys/query') && id in (await request.clone().json() as {device_keys: object}).device_keys
const knows = async ({engine}: Achat, id: string, deviceId: string | null) =>
  expect((await engine.rpc.encryption.userSecurity({user_id: id})).devices.map(({device_id}) => device_id)).toContain(deviceId)

/** `change` comes once the engine has asked about somebody, and the first news about keys after that. */
const beforeFirstNews = ({network}: Phone, id: string, change: () => Promise<void>) => {
  const [looked, changed] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  network.between = async (request, send) => {
    const news = await newsIn(request)
    if (news?.connection === OF_KEYS && news.isFirst) await changed.promise
    const isLook = await asksAbout(request, id)
    const answer = await send(request)
    if (isLook) looked.resolve()
    return answer
  }
  return looked.promise.then(change).then(changed.resolve)
}

it('knows a device that somebody adds while achat is being opened', async () => {
  const {bob, friend, homeserver, roomId, open, phone} = await people()
  const first = await open()
  await first.unlock()
  await first.untilItHas(roomId)
  await first.stop()
  let added: string | null = null
  const change = beforeFirstNews(phone, bob.getUserId()!, async () => {
    const other = await device(homeserver, friend)
    added = other.getDeviceId()
    other.stopClient()
  })
  const achat = await open()
  await change
  await soon(() => knows(achat, bob.getUserId()!, added))
})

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

it.each([['for rooms', 'room-list'], ['for keys', OF_KEYS]])('knows a device that somebody adds while the connection %s begins anew', async (_, forgotten) => {
  const {bob, friend, homeserver, roomId, open, phone} = await people()
  const id = bob.getUserId()!
  const achat = await open()
  await achat.unlock()
  await achat.untilItHas(roomId)
  await soon(() => knows(achat, id, bob.getDeviceId()))
  const [begins, looked, added] = [Promise.withResolvers<void>(), Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  let hasForgotten = false
  phone.network.between = async (request, send) => {
    const isLook = await asksAbout(request, id)
    const news = await newsIn(request)
    if (news?.connection === forgotten) {
      if (news.isFirst) {
        begins.resolve()
        await added.promise
      } else if (!hasForgotten) {
        hasForgotten = true
        return Response.json({errcode: 'M_UNKNOWN_POS', error: 'Unknown position'}, {status: 400})
      }
    }
    const answer = await send(request)
    if (isLook) looked.resolve()
    return answer
  }
  phone.network.setOnline(false) // ends the ones that wait at the server
  phone.network.setOnline(true)
  await begins.promise
  if (forgotten === OF_KEYS) await looked.promise // only then the engine asks about everybody
  const other = await device(homeserver, friend)
  other.stopClient()
  added.resolve()
  await soon(() => knows(achat, id, other.getDeviceId()))
})

it('knows it also if the first news of a connection that broke off come late', async () => {
  const {bob, friend, homeserver, roomId, open, phone} = await people()
  const id = bob.getUserId()!
  const achat = await open()
  await achat.unlock()
  await achat.untilItHas(roomId)
  await soon(() => knows(achat, id, bob.getDeviceId()))
  await achat.stop()
  const step = () => Promise.withResolvers<void>()
  const [begins, asks, answered, breaks, looked, added, isOver] = [step(), step(), step(), step(), step(), step(), step()]
  let [firsts, isAsking, isBroken] = [0, false, false]
  phone.network.between = async (request, send) => {
    const news = await newsIn(request)
    if (news && news.connection !== OF_KEYS) {
      if (isBroken) return send(request)
      const broken = breaks.promise.then(() => { throw new TypeError('Failed to fetch') })
      // An answer would wait for the question, too. Only what breaks off gets through to the engine.
      return Promise.race([send(request).then(answer => (isAsking ? broken : answer)), broken])
    }
    if (request.url.endsWith('/createRoom')) { // for a question to compare emoji. Until that's over, all news wait (src/engine/newsAfterAsking.ts)
      asks.resolve()
      await isOver.promise
      return refusal(403, 'M_FORBIDDEN') // so nobody gets to hear it
    }
    const nth = news?.isFirst ? ++firsts : 0
    if (nth === 1) {
      begins.resolve()
      await asks.promise
    } else if (nth) await added.promise
    const isLook = await asksAbout(request, id)
    const answer = await send(request)
    if (nth === 1) answered.resolve()
    if (isLook && firsts > 1) looked.resolve()
    return answer
  }
  const again = await open()
  await begins.promise
  isAsking = true
  again.engine.rpc.encryption.requestVerification({user_id: id}).catch(() => {})
  await answered.promise
  await pause(200) // until they wait for the question
  isBroken = true
  breaks.resolve() // the engine hears of that at once, and begins anew with both
  await looked.promise
  const other = await device(homeserver, friend)
  other.stopClient()
  isOver.resolve()
  await pause(500) // in which those from before come
  added.resolve()
  await soon(() => knows(again, id, other.getDeviceId()))
})
