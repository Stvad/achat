// Keys come in messages from device to device. The homeserver deletes those before the position that it's asked from, so nothing may ask from a position whose
// messages the engine hasn't stored (src/engine/onlineAsks.ts).
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'

it('leaves a key on the server until the engine has stored it, however often achat opens meanwhile', async () => {
  const {alice, bob, homeserver, roomId, open, phone} = await people()
  const {databases, network} = phone
  /** Up to where the engine has stored what came. */
  const stored = async () => {
    const answer = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error!)
    })
    const name = (await databases.databases()).find(one => one.name!.endsWith('::matrix-sdk-crypto'))?.name
    if (!name) return 0
    const database = await answer(databases.open(name))
    const position = await answer(database.transaction('core').objectStore('core').get('next_batch_token') as IDBRequest<string | undefined>)
    database.close()
    return position ? Number(JSON.parse(atob(position))) : 0
  }
  const wrong: string[] = []
  let [isBroken, asked, tries] = [false, 0, 0]
  network.between = async (request, send) => {
    const {pathname, searchParams} = new URL(request.url)
    // A lost key could come from the backup, and nobody would notice.
    if (pathname.includes('/room_keys/keys')) return Response.json({errcode: 'M_NOT_FOUND', error: 'No keys'}, {status: 404})
    if (!pathname.endsWith('/sync')) return send(request)
    if (searchParams.has('since')) wrong.push(`${pathname} from ${searchParams.get('since')}`)
    const {extensions} = JSON.parse(await request.clone().text() || '{}') as {extensions?: {to_device?: {since?: string}}}
    const since = extensions?.to_device?.since
    if (since) {
      asked++
      const now = await stored()
      if (!(Number(since) <= now)) wrong.push(`the engine, from ${since} with ${now} stored`)
    }
    if (!isBroken || request.method === 'GET') return send(request) // only the engine's own is broken: an older one could delete keys
    tries++
    return Response.json({}, {status: 502})
  }
  const say = async (body: string) => {
    await bob.getCrypto()!.forceDiscardSession(roomId) // so that it has a key of its own
    await bob.sendTextMessage(roomId, body)
  }

  const first = await open()
  await Promise.all([first.untilItHas(roomId), first.untilBobKnowsIt()])
  const token = await first.engine.rpc.session.accessToken()
  const reads = (achat: typeof first, text: string) => soon(() => expect(achat.chat.messages(roomId).map(({body}) => body)).toContain(text))
  await say('the first')
  await reads(first, 'the first')
  await first.stop()
  alice.stopClient() // or she could pass keys on

  /** What waits on the server for this device. Asking from where the engine is deletes only what that has. */
  const waiting = async () => {
    const answer = await fetch(`${homeserver}/_matrix/client/unstable/org.matrix.simplified_msc3575/sync?timeout=0`, {
      method: 'POST', headers: {'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({conn_id: 'test', extensions: {to_device: {enabled: true, since: String(await stored())}}}),
    })
    const {extensions} = await answer.json() as {extensions: {to_device: {events: object[]}}}
    return extensions.to_device.events.map(event => JSON.stringify(event))
  }
  await say('while achat was closed')
  const before = await waiting()
  expect(before).not.toEqual([])
  isBroken = true
  for (const more of ['more comes meanwhile', null]) {
    tries = 0
    const {untilItHas, cutOff} = await open()
    await untilItHas(roomId)
    await soon(() => expect(tries).toBeGreaterThan(3))
    cutOff()
    if (more) await say(more)
  }
  const after = await waiting()
  expect(after, 'the server still has them all, whatever else has come').toEqual(expect.arrayContaining(before))
  expect(after.length).toBeGreaterThan(before.length)
  isBroken = false
  const last = await open()
  await last.untilItHas(roomId)
  for (const text of ['while achat was closed', 'more comes meanwhile']) await reads(last, text)
  expect(asked, 'the engine asks from a position').toBeGreaterThan(3)
  expect(wrong).toEqual([])
  expect(await stored(), 'what the engine has stored is a position of the server’s').toBeGreaterThan(0)
})
