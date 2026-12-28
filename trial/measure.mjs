#!/usr/bin/env node
// For the trial of issue #24: how long the service worker takes for a message whose key came while achat was closed, by a peek and with
// the whole engine, on a slowed-down processor and with a server that's 150 ms away. After `pnpm build`:
//   node trial/measure.mjs chromium|webkit [--cpu 4] [--rooms 40] [--times 5]
import {execFileSync} from 'node:child_process'
import {mkdtempSync, readdirSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {parseArgs} from 'node:util'
import * as playwright from 'playwright'
import {setUp, until} from '../scripts/browser/fixture.mjs'
import {addTrial, askWorker, signInWithTokens} from '../scripts/browser/trialWorker.mjs'
import {startHomeserver} from '../scripts/homeserver.mjs'
import {slowProcessor} from '../scripts/measure/slow.mjs'

const {values: {cpu, rooms, times, only}, positionals: [browserName = 'chromium']} = parseArgs({allowPositionals: true, options: {
  cpu: {type: 'string', default: '4'}, rooms: {type: 'string', default: '40'}, times: {type: 'string', default: '5'}, only: {type: 'string'},
}})
const say = console.log
for (const method of ['log', 'debug', 'info', 'warn', 'trace', 'error']) console[method] = () => {}
const profile = mkdtempSync(join(tmpdir(), 'achat-peek-'))
const homeserver = await startHomeserver()
const openBrowser = options => playwright[browserName].launchPersistentContext(profile, options)
const world = await setUp({openBrowser, browserName, scenario: 'measure', homeserver: homeserver.url})
/** Of the largest process of this browser that runs pages, in MB. */
let current = world.context
const memory = () => {
  const rows = execFileSync('ps', ['-axww', '-o', 'pid=,ppid=,rss=,args='], {encoding: 'utf8', maxBuffer: 1e8}).split('\n').map(row => /^ *(\d+) +(\d+) +(\d+) (.*)$/.exec(row)).filter(Boolean)
  const found = new Set(rows.filter(([,,,, args]) => args.includes(profile)).map(([, pid]) => pid))
  for (let before = -1; before !== found.size;) {
    before = found.size
    for (const [, pid, parent] of rows) if (found.has(parent)) found.add(pid)
  }
  return Math.round(Math.max(0, ...rows.filter(([, pid,,, args]) => found.has(pid) && /--type=renderer|WebContent|WebProcess/.test(args)).map(([,,, kb]) => Number(kb))) / 1024)
}
let normalSpeed = async () => {}
try {
  const {page, context, app, alice, bob, roomId, answers, homeserver: url} = world
  addTrial(answers, {more: ['engine']})
  for (let left = Number(rooms); left > 0; left -= 10) {
    await Promise.all(Array.from({length: Math.min(10, left)}, async (_, i) => {
      const {room_id: room} = await alice.createRoom({name: `Room ${left - i}`})
      for (const body of ['one', 'two', 'three']) await alice.sendTextMessage(room, body)
    }))
  }
  const auth = await signInWithTokens(world)
  const message = async body => {
    await bob.getCrypto().forceDiscardSession(roomId)
    const {event_id: eventId} = await bob.sendTextMessage(roomId, body)
    const {sender, content} = await (await fetch(`${url}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(eventId)}`, {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})).json()
    return {roomId, sender: sender, content}
  }
  let beside = await context.newPage()
  await beside.goto(`${app}/icon-192.png`)
  const first = await message('first')
  await until('the engine to know whose device it is', async () => (await askWorker(beside, first)).text === 'first')
  await page.goto('about:blank')
  const speed = () => beside.evaluate(() => {
    const started = performance.now()
    let sum = 0
    for (let i = 0; i < 3e7; i++) sum += i % 7
    return performance.now() - started + sum * 0
  })
  const before = await speed()
  auth.slowMs = 150
  world.gate.beforePreflight = () => new Promise(resolve => setTimeout(resolve, 150))
  if (Number(cpu) > 1) normalSpeed = slowProcessor(profile, Number(cpu))
  const isSlow = async () => Number(cpu) <= 1 || await speed() > before * 1.5
  await until('it to be slow', isSlow)
  say(`${browserName}: the processor is ${(await speed() / before).toFixed(1)} times as slow, ${rooms} rooms`)
  const middle = list => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)]
  for (const [name, kind] of [['peek, login still good', 'trial'], ['peek, login renewed', 'trial'], ['whole engine, login renewed', 'engineOnce']]) {
    if (only && !name.includes(only)) continue
    const results = []
    let [least, most] = [0, 0]
    for (let i = 0; i < Number(times); i++) {
      const push = await message(`${name} ${i}`)
      // Anew, or the engine would still be there compiled from the time when achat was open.
      await current.close()
      current = await openBrowser({viewport: {width: 390, height: 844}})
      beside = await current.newPage()
      await beside.goto(`${app}/icon-192.png`)
      await until('it to be slow', isSlow)
      least = Math.max(least, memory())
      if (browserName === 'chromium') { // it runs already, for that page. WebKit has no way to end it.
        const devtools = await current.newCDPSession(beside)
        await devtools.send('ServiceWorker.enable')
        await devtools.send('ServiceWorker.stopAllWorkers')
      }
      if (name.includes('renewed')) auth.expireAll()
      const looking = setInterval(() => { most = Math.max(most, memory()) }, 300)
      const started = performance.now()
      const file = `/assets/${readdirSync('dist/assets').find(one => /^sable_wasm_bg.*\.wasm$/.test(one))}`
      const answer = await askWorker(beside, kind === 'trial' ? push : {file, push}, kind)
      clearInterval(looking)
      if (!answer.text) say(`  ${name}: ${JSON.stringify(answer)}`)
      else results.push({whole: Math.round(performance.now() - started), ...answer.times})
    }
    if (!results.length) continue
    const parts = Object.keys(results[0]).map(part => `${part} ${middle(results.map(one => one[part]))}`)
    say(`  ${name}: ${parts.join(', ')} ms (middle of ${results.length}, slowest ${Math.max(...results.map(({whole}) => whole))}); ${least} MB before, up to ${most} MB`)
  }
  say(`  refused renewals: ${auth.refusals}`)
} catch (error) {
  say(`${browserName}: ${error.stack}`)
} finally {
  await normalSpeed()
  await world.finish()
  await current.close()
  homeserver.stop()
  rmSync(profile, {recursive: true, force: true})
}
process.exit()
