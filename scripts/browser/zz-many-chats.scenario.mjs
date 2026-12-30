// Only on this branch: what it costs to look up how far the last message of each chat got.
import {writeFileSync, mkdirSync} from 'node:fs'
import {encryption, openRoom, plainText} from './fixture.mjs'
const MANY = 120
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
export const run = async ({page, app, gate, homeserver, alice, bob, signIn, unlock}) => {
  const log = []
  const ids = []
  for (let n = 0; n < MANY; n += 6) await Promise.all(Array.from({length: 6}, async (_, i) => {
    const {room_id: id} = await alice.createRoom({name: `Chat ${n + i}.`, invite: [bob.getUserId()], is_direct: true, ...(i % 2 && {initial_state: [encryption]})})
    await bob.joinRoom(id)
    for (let k = 0; k < 5; k++) await plainText(bob, id, `earlier ${k}`)
    const {event_id: last} = await (await plainText(alice, id, `mine ${n + i}`)).json()
    if (i < 3) await fetch(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(id)}/receipt/m.read/${encodeURIComponent(last)}`, {method: 'POST', headers: {Authorization: `Bearer ${bob.getAccessToken()}`}, body: '{}'})
    ids.push(id)
  }))
  await alice.setAccountData('m.direct', {[bob.getUserId()]: ids})
  let [syncs, other] = [0, 0]
  gate.meddle = ({path}) => { if (/\/sync/.test(path)) syncs++; else other++ }
  const start = Date.now()
  const note = async what => log.push({what, ms: Date.now() - start, syncs, other, read: await page.locator('.rooms .mark[data-strong]').count(), sent: await page.locator('.rooms .mark:not([data-strong])').count(), kept: await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('achat.reached')).length)})
  await page.goto(app)
  await signIn()
  await note('signed in')
  await unlock()
  await note('unlocked')
  const settled = async (what, most = 60) => {
    for (let i = 0; i < most; i++) {
      await sleep(500)
      if (i % 4 === 0) await note(what)
      if (log.at(-1).read >= MANY / 2) break
    }
    await note(`${what}: done`)
  }
  const opening = settled('looking')
  await sleep(1000)
  const from = Date.now()
  await plainText(bob, ids[0], 'how fast')
  await page.locator('.rooms').getByText('how fast').waitFor()
  log.push({what: 'a new message took', ms: Date.now() - from})
  await opening
  await page.reload()
  await page.locator('.rooms .mark').first().waitFor()
  await note('after a restart')
  await sleep(4000)
  await note('4 s later')
  mkdirSync('shots', {recursive: true})
  writeFileSync('shots/many.json', JSON.stringify(log, null, 1))
  await openRoom(page, /Chat 3\./)
}
