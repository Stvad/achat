// Keys come in messages from device to device. The homeserver deletes those before the position that it's asked from, so nothing may ask from a position whose
// messages the engine hasn't stored (src/engine/onlineAsks.ts).
import {expect, it, vi} from 'vitest'
import {people, soon} from './achat.ts'
import {post} from './shared.ts'

const answer = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})
/** Up to where the engine has stored what came for this device. */
const storedOn = async (databases: IDBFactory) => {
  const {name} = (await databases.databases()).find(({name}) => name!.endsWith('::matrix-sdk-crypto')) ?? {}
  if (!name) return 0
  const database = await answer(databases.open(name))
  const position = await answer<string | undefined>(database.transaction('core').objectStore('core').get('next_batch_token'))
  database.close()
  return position ? Number(JSON.parse(atob(position))) : 0
}

it('leaves a key on the server until the engine has stored it, however often achat is opened before that', async () => {
  const said = vi.spyOn(console, 'error')
  const {bob, roomId, homeserver, phone, open} = await people()
  const first = await open()
  await first.untilBobKnowsIt()
  const token = await first.engine.rpc.session.accessToken()
  await first.untilItHas(roomId)
  await soon(async () => expect(await storedOn(phone.databases)).toBeGreaterThan(0))
  await first.stop()
  /** With a key of its own. */
  const say = async (body: string) => {
    await bob.getCrypto()!.forceDiscardSession(roomId)
    await bob.sendTextMessage(roomId, body)
  }
  /** What waits for this device on the server and isn't stored here. Asking from there deletes only what is. */
  const waiting = async () => {
    const extensions = {to_device: {enabled: true, since: String(await storedOn(phone.databases))}}
    const got = await (await post(`${homeserver}/_matrix/client/unstable/org.matrix.simplified_msc3575/sync?timeout=0`, token, {conn_id: 'test', extensions})).json()
    return (got as {extensions: {to_device: {events: unknown[]}}}).extensions.to_device.events.map(event => JSON.stringify(event))
  }
  await say('while achat was closed')
  const before = await waiting()
  expect(before.length).toBeGreaterThan(0)

  const wrong: string[] = []
  let [checked, tries, isBroken] = [0, 0, true]
  phone.network.between = async (request, send) => {
    const {pathname, searchParams} = new URL(request.url)
    if (!pathname.endsWith('/sync')) return send(request)
    if (request.method === 'GET') {
      if (searchParams.has('since')) wrong.push(`${pathname} from ${searchParams.get('since')}`)
      return send(request)
    }
    const {since} = (await request.clone().json() as {extensions?: {to_device?: {since?: string}}}).extensions?.to_device ?? {}
    if (since) {
      checked++
      const stored = await storedOn(phone.databases)
      if (!(Number(since) <= stored)) wrong.push(`the engine, from ${since} with ${stored} stored`)
    }
    if (!isBroken) return send(request)
    tries++
    return Response.json({}, {status: 502})
  }
  for (const more of ['more comes meanwhile', '']) {
    tries = 0
    const {untilItHas, cutOff} = await open()
    await untilItHas(roomId)
    await soon(() => expect(tries).toBeGreaterThan(3))
    cutOff()
    if (more) await say(more)
  }
  const after = await waiting()
  expect(after).toEqual(expect.arrayContaining(before))
  expect(after.length).toBeGreaterThan(before.length)
  isBroken = false
  const {chat, untilItHas} = await open()
  await untilItHas(roomId)
  // Without the recovery key, so from what waited.
  await soon(() => expect(chat.messages(roomId).map(({body}) => body)).toEqual(expect.arrayContaining(['while achat was closed', 'more comes meanwhile'])))
  expect(wrong).toEqual([])
  expect(said, 'or the engine asks for something that has to be looked at').not.toHaveBeenCalledWith(expect.stringContaining('achat refused a sync'))
  expect(checked).toBeGreaterThan(3)
})
