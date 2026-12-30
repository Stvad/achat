import {writeFileSync, mkdirSync} from 'node:fs'
import {plainText, sendInThread} from './fixture.mjs'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
export const run = async ({page, app, alice, bob, signIn, unlock}) => {
  const [me, him] = [alice.getUserId(), bob.getUserId()]
  const log = []
  const names = {}
  const short = text => { let s = text; for (const [id, n] of Object.entries(names)) s = s.replaceAll(id, `<${n}>`); return s.replaceAll(me, 'ME').replaceAll(him, 'HIM') }
  const note = (what, data) => log.push({what, data: short(typeof data === 'string' ? data : JSON.stringify(data))})
  const call = async (who, method, path, body = {}) => { const r = await fetch(`${who.baseUrl}/_matrix/client/v3/${path}`, {method, headers: {Authorization: `Bearer ${who.getAccessToken()}`}, body: JSON.stringify(body)}); return r.json() }
  const room = async name => { const {room_id: id} = await alice.createRoom({name, invite: [him], is_direct: true}); await bob.joinRoom(id); names[id] = name; return id }
  const send = async (id, body, who = alice) => { const {event_id: e} = await (await plainText(who, id, body)).json(); names[e] = `${body}`; return e }
  const react = async (id, about, key = '👍') => (await call(bob, 'PUT', `rooms/${encodeURIComponent(id)}/send/m.reaction/${crypto.randomUUID()}`, {'m.relates_to': {rel_type: 'm.annotation', event_id: about, key}})).event_id
  const redact = (id, event) => call(bob, 'PUT', `rooms/${encodeURIComponent(id)}/redact/${encodeURIComponent(event)}/${crypto.randomUUID()}`)
  const read = (id, event) => call(bob, 'POST', `rooms/${encodeURIComponent(id)}/receipt/m.read/${encodeURIComponent(event)}`)
  const look = async (id, what, ids) => {
    const got = await page.evaluate(async ([room_id, event_ids]) => {
      const {timeline} = globalThis.probeRpc
      const line = i => `${i.content.body ?? i.content.kind}@${i.timestamp} read=${JSON.stringify(i.read_timestamps)} reactions=${JSON.stringify(i.reactions)}`
      const {subscription, items} = await timeline.subscribe({room_id, hidden_events: false})
      await timeline.unsubscribe({subscription})
      const hidden = await timeline.subscribe({room_id, hidden_events: true})
      await timeline.unsubscribe({subscription: hidden.subscription})
      const out = {list: items.filter(i => i.content.kind === 'message').map(line), hidden: hidden.items.slice(-6).map(i => `${i.row} ${i.visibility} ${i.sender} ${line(i)}`)}
      out.single = await timeline.eventItems({room_id, event_ids}).then(all => all.map(line), String)
      out.alone = []
      for (const one of event_ids) out.alone.push(await timeline.eventItems({room_id, event_ids: [one]}).then(all => all.map(line), String))
      const raw = e => ({type: e.type, sender: e.sender, ts: e.origin_server_ts, content: e.content, redacted: !!e.unsigned?.redacted_because, by: e.unsigned?.redacted_because?.origin_server_ts})
      out.reactions = (await timeline.events({room_id, event_type: 'm.reaction', limit: 10})).map(raw)
      out.redactions = (await timeline.events({room_id, event_type: 'm.room.redaction', limit: 10})).map(raw)
      return out
    }, [id, ids])
    for (const [k, v] of Object.entries(got)) note(`${what}: ${k}`, v)
  }
  const rooms = ['before', 'behind', 'after', 'gone', 'edited', 'thread']
  const id = {}
  for (const name of rooms) id[name] = await room(name)
  await alice.setAccountData('m.direct', {[him]: Object.values(id)})
  const all = {}
  for (const name of rooms) { all[name] = []; for (const n of ['one', 'two', 'three', 'four']) all[name].push(await send(id[name], `${name}-${n}`)) }
  const both = async when => { for (const name of rooms) await look(id[name], `${when} ${name}`, all[name]) }
  try {
    // Before this device is there: a receipt at two, then a reaction to one.
    await read(id.before, all.before[1]); await react(id.before, all.before[0])
    await page.goto(app); await signIn(); await unlock(); await sleep(5000)
    await read(id.behind, all.behind[1]); await sleep(300); await react(id.behind, all.behind[0])
    await react(id.after, all.after[0]); await sleep(300); await read(id.after, all.after[2])
    await read(id.gone, all.gone[1]); await sleep(300); const r = await react(id.gone, all.gone[0]); await sleep(300); await redact(id.gone, r)
    const his = await send(id.edited, 'his words', bob); await sleep(200); all.edited.push(await send(id.edited, 'mine after')); await sleep(200)
    await call(bob, 'PUT', `rooms/${encodeURIComponent(id.edited)}/send/m.room.message/${crypto.randomUUID()}`, {msgtype: 'm.text', body: '* better', 'm.new_content': {msgtype: 'm.text', body: 'better'}, 'm.relates_to': {rel_type: 'm.replace', event_id: his}})
    const {event_id: reply} = await sendInThread(alice, id.thread, all.thread[0], 'reply'); await read(id.thread, all.thread[1]); await sleep(200); await react(id.thread, reply)
    await sleep(3000)
    await both('live')
    await page.reload(); await page.getByRole('link', {name: /behind/}).waitFor(); await sleep(4000)
    await both('restarted')
  } catch (error) { note('error', String(error.stack)) } finally {
    mkdirSync('shots', {recursive: true})
    writeFileSync('shots/reactions.json', JSON.stringify(log, null, 1))
  }
}
