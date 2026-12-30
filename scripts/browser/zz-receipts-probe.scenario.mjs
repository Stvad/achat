import {writeFileSync, mkdirSync} from 'node:fs'
import {encryption, plainText} from './fixture.mjs'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
export const run = async ({page, app, gate, alice, bob, roomId: secret, signIn, unlock}) => {
  const [me, him] = [alice.getUserId(), bob.getUserId()]
  const log = []
  const note = (what, data) => log.push({t: new Date().toISOString().slice(14, 23), what, data})
  const room = async (name, options = {}) => {
    const {room_id: id} = await alice.createRoom({name, invite: [him], ...options})
    await bob.joinRoom(id)
    return id
  }
  const send = async (id, body, who = alice) => (await (await plainText(who, id, body)).json()).event_id
  const read = (id, eventId, who = bob) => fetch(`${who.baseUrl}/_matrix/client/v3/rooms/${encodeURIComponent(id)}/receipt/m.read/${encodeURIComponent(eventId)}`, {method: 'POST', headers: {Authorization: `Bearer ${who.getAccessToken()}`}, body: '{}'}).then(r => r.status)
  const names = {[secret]: 'secret'}
  const named = async (name, options) => { const id = await room(name, options); names[id] = name; return id }
  const [before, unread, live, enc] = [await named('Read before'), await named('Read later'), await named('Live'), await named('Locked', {initial_state: [encryption]})]
  const a = await send(before, 'mine, read before'); await send(before, 'and a second'); 
  await read(before, a)
  const b2 = await send(before, 'the third'); await read(before, b2)
  const u = await send(unread, 'mine, read later')
  const l = await send(live, 'mine, live')
  const {event_id: e} = await alice.sendTextMessage(enc, 'locked words')
  const short = text => { let s = text; for (const [id, n] of Object.entries(names)) s = s.replaceAll(id, `<${n}>`); return s.replaceAll(me, 'ME').replaceAll(him, 'HIM') }
  const asked = new Set()
  gate.meddle = ({path, body}) => {
    if (/sync/.test(path) && body) {
      const {extensions, lists, room_subscriptions} = JSON.parse(body)
      const said = short(JSON.stringify({receipts: extensions?.receipts, typing: extensions?.typing, lists: Object.fromEntries(Object.entries(lists ?? {}).map(([k, v]) => [k, v.ranges])), subs: Object.keys(room_subscriptions ?? {})}))
      if (!asked.has(said)) { asked.add(said); note('request', said) }
    }
    return undefined
  }
  gate.changeSync = sync => { const r = sync.extensions?.receipts?.rooms; if (r && Object.keys(r).length) note('server receipts', short(JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.content]))))) }
  const events = async () => { const got = await page.evaluate(() => globalThis.probeEvents.splice(0).map(({at, event}) => ({at, type: event.type, short: JSON.stringify(event).slice(0, 160)}))); return got.map(x => short(`${x.at % 100000} ${x.short}`)) }
  const items = async (id, eventId, what) => note(`eventItems ${what}`, await page.evaluate(async ([room_id, id]) => { const t = performance.now(); try { const [i] = await globalThis.probeRpc.timeline.eventItems({room_id, event_ids: [id]}); return {ms: Math.round(performance.now() - t), read_by: i?.read_by, stamps: i?.read_timestamps} } catch (x) { return String(x) } }, [id, eventId]))
  const subscribe = async (id, what, keep = false) => {
    const got = await page.evaluate(async ([room_id, keep]) => {
      const t = performance.now()
      const {subscription, items} = await globalThis.probeRpc.timeline.subscribe({room_id, hidden_events: false})
      const ms = Math.round(performance.now() - t)
      if (!keep) await globalThis.probeRpc.timeline.unsubscribe({subscription})
      return {ms, subscription, items: items.filter(i => i.event_id).map(i => ({kind: i.content.kind, body: i.content.body, own: i.is_own, read_by: i.read_by, stamps: i.read_timestamps}))}
    }, [id, keep])
    note(`subscribe ${what}`, short(JSON.stringify(got)))
    return got.subscription
  }
  try {
    await page.goto(app)
    await signIn()
    await unlock()
    await sleep(3000)
    await events()
    await items(before, b2, 'read before sign-in'); await items(unread, u, 'not read')
    note('stored receipts?', await page.evaluate(async id => { try { return JSON.stringify(await globalThis.probeRpc.timeline.events({room_id: id, event_type: 'm.receipt', limit: 5})) } catch (x) { return String(x) } }, before))
    await subscribe(before, 'read before sign-in, never opened')
    await subscribe(enc, 'locked, never opened')
    await sleep(2500)
    await subscribe(before, 'the same again, 2.5 s later')
    note('events by then', await events())
    note('bob reads "Read later" while only the list shows', await read(unread, u))
    await sleep(5000)
    note('events after that', await events())
    await items(unread, u, 'read while closed')
    await subscribe(unread, 'read while closed')
    await sleep(3000)
    await subscribe(unread, 'the same again, 3 s later')
    note('events by then', await events())
    const sub = await subscribe(live, 'live, kept', true)
    await sleep(3000)
    await events()
    note('bob reads "Live" with a subscription kept', await read(live, l))
    await sleep(4000)
    note('events after that', await events())
    const l2 = await send(live, 'second live')
    await sleep(2000)
    await events()
    note('bob reads second', await read(live, l2))
    await sleep(4000)
    note('events after that', await events())
    await page.evaluate(subscription => globalThis.probeRpc.timeline.unsubscribe({subscription}), sub)
    const l3 = await send(live, 'third, after unsubscribing')
    await sleep(2000)
    await events()
    note('bob reads third', await read(live, l3))
    await sleep(4000)
    note('events after that', await events())
    await subscribe(live, 'after having unsubscribed')
    note('bob reads the locked one', await read(enc, e))
    await sleep(3000)
    note('listItem?', short(await page.evaluate(async id => JSON.stringify(await globalThis.probeRpc.rooms.listItem({room_id: id})).slice(0, 1500), enc)))
    await page.reload()
    await page.getByRole('link', {name: /Read later/}).waitFor()
    await sleep(4000)
    await events()
    for (const [id, what] of [[before, 'before'], [unread, 'later'], [live, 'live'], [enc, 'locked']]) await subscribe(id, `after a reload: ${what}`)
    const t = await send(before, 'fourth, by the other device')
    await sleep(2000); await read(before, t); await sleep(3000)
    await subscribe(before, 'fourth, closed, read')
  } catch (error) { note('error', String(error.stack)) } finally {
    gate.meddle = null; gate.changeSync = null
    mkdirSync('shots', {recursive: true})
    writeFileSync('shots/probe.json', JSON.stringify(log, null, 1))
  }
}
