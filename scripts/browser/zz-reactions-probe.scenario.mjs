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
  const send = async (id, body, who = alice) => (await (await plainText(who, id, body)).json()).event_id
  const react = async (id, about, key = '👍') => (await call(bob, 'PUT', `rooms/${encodeURIComponent(id)}/send/m.reaction/${crypto.randomUUID()}`, {'m.relates_to': {rel_type: 'm.annotation', event_id: about, key}})).event_id
  const redact = (id, event) => call(bob, 'PUT', `rooms/${encodeURIComponent(id)}/redact/${encodeURIComponent(event)}/${crypto.randomUUID()}`)
  const read = (id, event) => call(bob, 'POST', `rooms/${encodeURIComponent(id)}/receipt/m.read/${encodeURIComponent(event)}`)
  const subscribe = async (id, what, keep = false) => {
    const got = await page.evaluate(async ([room_id, keep]) => {
      const {subscription, items} = await globalThis.probeRpc.timeline.subscribe({room_id, hidden_events: false})
      if (!keep) await globalThis.probeRpc.timeline.unsubscribe({subscription})
      return items.filter(i => i.content.kind === 'message').map(i => `${i.content.body}@${i.timestamp % 1e6} read_by=${JSON.stringify(i.read_timestamps)} reactions=${JSON.stringify(i.reactions)} thread=${i.thread_root ? 'yes' : ''}`)
    }, [id, keep])
    note(what, got)
  }
  const events = async what => { const got = await page.evaluate(() => globalThis.probeEvents.splice(0).map(({event}) => JSON.stringify(event).slice(0, 700))); note(what, got.filter(e => !/sync_status|presence/.test(e))) }
  const [before, closed, live, gone, thread, receipt] = [await room('before'), await room('closed'), await room('live'), await room('gone'), await room('thread'), await room('receipt')]
  await alice.setAccountData('m.direct', {[him]: [before, closed, live, gone, thread, receipt]})
  const three = async id => { const ids = []; for (const n of ['one', 'two', 'three']) ids.push(await send(id, n)); return ids }
  const all = {}
  for (const id of [before, closed, live, gone, thread, receipt]) all[id] = await three(id)
  await react(before, all[before][0])
  try {
    await page.goto(app); await signIn(); await unlock(); await sleep(4000)
    await subscribe(before, 'reacted to one before sign-in; three was last')
    await events('until then')
    await react(closed, all[closed][0]); await sleep(3000)
    await events('events of a reaction to one, in a closed chat')
    await subscribe(closed, 'reacted to one, closed')
    await subscribe(live, 'live, before', true)
    await events('x')
    await react(live, all[live][1]); await sleep(3000)
    await events('live events of a reaction to two')
    await send(live, 'four'); await sleep(2000)
    await subscribe(live, 'live after, with four')
    const r = await react(gone, all[gone][1]); await sleep(2500)
    await subscribe(gone, 'reacted to two')
    await events('x'); await redact(gone, r); await sleep(2500)
    await events('events of taking it back'); await subscribe(gone, 'taken back')
    const {event_id: reply} = await sendInThread(alice, thread, all[thread][0], 'reply'); await send(thread, 'four'); await react(thread, reply); await sleep(3000)
    await subscribe(thread, 'reacted to a reply in a thread, then four was already there')
    await read(receipt, all[receipt][1]); await react(receipt, all[receipt][0]); await sleep(3000)
    await subscribe(receipt, 'receipt at two, then a reaction to one')
    await page.reload(); await page.getByRole('link', {name: /closed/}).waitFor(); await sleep(4000)
    for (const [id, what] of [[before, 'before'], [closed, 'closed'], [gone, 'gone'], [receipt, 'receipt']]) await subscribe(id, `after a restart: ${what}`)
  } catch (error) { note('error', String(error.stack)) } finally {
    mkdirSync('shots', {recursive: true})
    writeFileSync('shots/reactions.json', JSON.stringify(log, null, 1))
  }
}
