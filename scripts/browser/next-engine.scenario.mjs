// A new engine takes a while to load. Meanwhile the version before runs on, and on a first visit achat says how far it is.
import assert from 'node:assert/strict'
import {mkdtempSync, readdirSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import * as playwright from 'playwright'
import {until} from './fixture.mjs'

const files = readdirSync('dist/assets')
const [entry, engine] = [/^index-.+\.js$/, /^sable_wasm_bg-.+\.wasm$/].map(name => files.find(file => name.test(file)))
const [nextEntry, nextEngine] = ['index-nextnext.js', 'sable_wasm_bg-nextnext.wasm']
/** The page of a next version. It names another script, which is the same, and another engine. */
const nextPage = () => readFileSync('dist/index.html', 'utf8').replaceAll(entry, nextEntry).replaceAll(engine, nextEngine)
  .replace(/<meta name="engine" content="(\w+)">\s*<meta name="older-engines" content="/, '<meta name="engine" content="next"><meta name="older-engines" content="$1=2099-01-01 ')

export const run = async ({page, browserName, app, gate, answers, signIn, unlock, step, shot}) => {
  const rooms = on => on.getByRole('link', {name: /Secret plans/}).waitFor()
  const running = () => page.evaluate(() => document.querySelector('script[type=module][src]').getAttribute('src').slice('/assets/'.length))
  const banner = page.getByText('A new version is ready.')
  const asked = []
  /** The new engine's answer, whose second half comes when `rest` is called. Until then it's slow but alive: after three
   *  seconds without a byte, public/sw.js would rightly ask anew at the next visit. */
  const inHalves = () => {
    const bytes = readFileSync(`dist/assets/${engine}`)
    let rest
    const come = new Promise(resolve => { rest = resolve })
    const send = async response => {
      asked.push(1)
      let sent = Math.floor(bytes.length / 2)
      response.writeHead(200, {'content-type': 'application/wasm'}).write(bytes.subarray(0, sent))
      const trickle = setInterval(() => response.write(bytes.subarray(sent, ++sent)), 500)
      await come
      clearInterval(trickle)
      response.end(bytes.subarray(sent))
    }
    return {send, rest: () => rest()}
  }

  await page.goto(app)
  await signIn()
  await unlock()
  const isKept = name => page.evaluate(async name => (await (await (await caches.open('achat-shell-v1')).match('/'))?.text())?.includes(name), name)
  await until('this version to be kept', () => isKept(entry))
  const device = gate.token

  const slow = inHalves()
  answers.set(`/assets/${nextEntry}`, response => response.writeHead(200, {'content-type': 'text/javascript'}).end(readFileSync(`dist/assets/${entry}`)))
  answers.set(`/assets/${nextEngine}`, slow.send)
  answers.set('/', nextPage())
  await page.goto('about:blank')
  await page.goto(`${app}/#/`)
  await rooms(page)
  assert.equal(await running(), entry)
  await until('the new engine to be on its way', () => asked.length)
  await page.goto('about:blank') // and right back
  await page.goto(`${app}/#/`)
  await rooms(page)
  assert.deepEqual([await running(), asked.length, await banner.count()], [entry, 1, 0])
  step('the version before opens at once while a new engine loads, and opening it again doesn’t begin that anew')

  slow.rest()
  await banner.waitFor()
  assert.ok(await isKept(nextEntry))
  await page.getByRole('button', {name: 'Reload'}).click()
  await until('the new version', async () => await running().catch(() => null) === nextEntry)
  await rooms(page)
  assert.deepEqual([gate.token, await page.getByRole('button', {name: 'Enter recovery key'}).count(), asked.length], [device, 0, 1])
  step('once all of it is here, achat offers it, and it starts from what has come')

  const slowAgain = inHalves()
  const profile = mkdtempSync(join(tmpdir(), 'achat-profile-'))
  answers.clear()
  const context = await playwright[browserName].launchPersistentContext(profile, {viewport: {width: 390, height: 844}})
  const first = await context.newPage()
  answers.set(engine, slowAgain.send)
  await first.goto(app)
  await first.getByText(/Loading achat, (49|50) %/).waitFor()
  assert.equal(await first.getByRole('button', {name: 'Try again'}).count(), 0)
  await shot('first-visit', first)
  slowAgain.rest()
  await first.getByLabel('Server').waitFor()
  await context.close()
  rmSync(profile, {recursive: true, force: true})
  step('a first visit says how much of achat has come')
}
