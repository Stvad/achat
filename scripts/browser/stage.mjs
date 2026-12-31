#!/usr/bin/env node
// The built app with a lived-in account, for looking at it: an invented person, her friends, and ten days of
// what they wrote. It stays open and runs the JavaScript it's sent, so whoever looks can act on what they see.
//   node scripts/browser/stage.mjs <name> [--only phone|computer] [--at <another checkout with its own build>]
// It prints its address once it's ready. Then, as often as wanted (see `scripts/browser/stage/README.md`):
//   curl -s --data-binary @step.js <address>
import {randomBytes} from 'node:crypto'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {text as bodyOf} from 'node:stream/consumers'
import {fileURLToPath} from 'node:url'
import {parseArgs, inspect} from 'node:util'
import {setTimeout as sleep} from 'node:timers/promises'
import {chromium} from 'playwright'
import * as fixture from './fixture.mjs'
import {unlockWith} from './newcomer.mjs'
import {freePort, startHomeserver} from '../homeserver.mjs'
import {tellStory} from './stage/story.mjs'

const {values: {only, at}, positionals: [name = 'stage']} = parseArgs({allowPositionals: true, options: {only: {type: 'string'}, at: {type: 'string'}}})
const IDLE_MS = 15 * 60_000
const shots = resolve(process.env.STAGE_SHOTS ?? join(tmpdir(), 'achat-stage'), `${name}-${process.pid}`)
mkdirSync(shots, {recursive: true})
const clockDir = fileURLToPath(new URL('stage/clock', import.meta.url))
if (at) process.chdir(at)

const say = console.log
for (const method of ['log', 'debug', 'info', 'warn', 'trace']) console[method] = () => {} // the SDK is talkative

const clockFolder = mkdtempSync(join(tmpdir(), 'achat-clock-'))
process.on('exit', () => rmSync(clockFolder, {recursive: true, force: true}))
const clock = join(clockFolder, 'offset')
writeFileSync(clock, '0')
Object.assign(process.env, {STAGE_CLOCK: clock, PYTHONPATH: clockDir, PYTHONDONTWRITEBYTECODE: '1'})
/** Sets the server's clock. It may only go forward. */
const setClock = async date => {
  writeFileSync(clock, String((date - Date.now()) / 1000))
  await sleep(120)
}

const homeserver = await startHomeserver()
const browser = await chromium.launch({
  // Nothing answers there, so the browser reaches only this computer, and nobody can sign in to a real server.
  proxy: {server: 'http://127.0.0.1:9', bypass: 'localhost,127.0.0.1'},
  handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false, // or a signal would end the browser and leave the rest
})
const VIEWS = {
  phone: {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true, deviceScaleFactor: 2},
  computer: {viewport: {width: 1280, height: 800}},
}
const problems = []
const openPage = async (view, {user, recoveryKey, room}) => {
  const gate = await fixture.startGate(homeserver.url)
  const served = await fixture.serveApp(gate.url)
  const context = await browser.newContext({...VIEWS[view], permissions: ['geolocation'], geolocation: {latitude: 46.45, longitude: 6.9}})
  context.setDefaultTimeout(10_000)
  const page = await context.newPage()
  page.on('pageerror', error => problems.push(`${view}: ${error.message}`))
  await page.goto(served.url)
  await fixture.fillSignIn(page, gate.url, user)
  await page.getByRole('link', {name: room}).first().waitFor({timeout: 40_000})
  await unlockWith(page, recoveryKey)
  await page.getByRole('button', {name: 'Enter recovery key'}).or(page.getByLabel('Recovery key or passphrase')).waitFor({state: 'detached', timeout: 40_000})
  return {page, gate, served}
}

const world = {fixture, shots, state: {}, sleep, problems, browser, homeserver, openPage}
const views = only ? [only] : Object.keys(VIEWS)
Object.assign(world, await tellStory({homeserver: homeserver.url, browser, setClock, open: async who => {
  const opened = await Promise.all(views.map(view => openPage(view, who)))
  views.forEach((view, i) => { world[view] = opened[i].page; world[`${view}Gate`] = opened[i].gate })
  return opened.map(({page}) => page)
}}))

let count = 0
/** Saves a picture and gives its path. `scheme` is 'light' or 'dark'. */
world.shot = async (page, label, scheme = 'light') => {
  await page.emulateMedia({colorScheme: scheme})
  const path = join(shots, `${String(++count).padStart(2, '0')}-${page === world.phone ? 'phone' : 'computer'}-${label}${scheme === 'dark' ? '-dark' : ''}.png`)
  await page.screenshot({path, animations: 'disabled'})
  return path
}

/** Opens a conversation from the list, and waits until its messages show. */
world.go = async (page, name) => {
  await page.evaluate(() => { location.hash = '#/' })
  await page.getByRole('link', {name}).first().click()
  await page.locator('.timeline:not([data-opening])').waitFor({timeout: 15_000})
}
/** Opens the menu of a message: by a long press on the phone, with the pointer on the computer. */
world.menu = async (page, text) => {
  const bubble = page.locator('.message', {hasText: text}).last().locator('.bubble')
  if (page === world.phone) return fixture.pressLong(page, bubble)
  await bubble.hover()
  await bubble.getByRole('button', {name: 'Message options'}).click()
  return page.getByRole('dialog')
}

const stop = async () => {
  await browser.close().catch(() => {})
  await homeserver.stop()
  process.exit(0)
}
let idle
const waitAgain = () => {
  clearTimeout(idle)
  idle = setTimeout(stop, IDLE_MS)
}
waitAgain()
const port = await freePort()
// It runs whatever it's sent, and any website open on this computer can send something to a port. So the
// address has a secret, which only whoever started it has read.
const path = `/${randomBytes(32).toString('base64url')}`
createServer(async (request, response) => {
  if (request.url !== path || request.method !== 'POST' || request.headers.origin !== undefined || request.headers.host !== `127.0.0.1:${port}`) {
    request.resume()
    return response.writeHead(403).end()
  }
  waitAgain()
  const code = await bodyOf(request).catch(() => null)
  if (code === null) return response.destroy()
  if (code.trim() === 'stop') { response.end('stopped\n'); return void stop() }
  const lines = []
  const names = ['log', ...Object.keys(world)]
  const values = [(...args) => lines.push(args.map(arg => (typeof arg === 'string' ? arg : inspect(arg, {depth: 4}))).join(' ')), ...Object.values(world)]
  try {
    const AsyncFunction = (async () => {}).constructor
    const result = await Promise.race([new AsyncFunction(...names, code)(...values), sleep(90_000).then(() => { throw new Error('This step took over 90 seconds, and may still be going on.') })])
    if (result !== undefined) lines.push(typeof result === 'string' ? result : inspect(result, {depth: 5, maxArrayLength: 200}))
  } catch (error) {
    lines.push(`FAILED ${error.stack?.split('\n').slice(0, 6).join('\n')}`)
  }
  if (problems.length) lines.push(`Errors: ${problems.splice(0).join(' | ')}`)
  response.end(`${lines.join('\n')}\n`)
  waitAgain()
}).listen(port, '127.0.0.1')
// A step that forgot an `await` may fail after its answer. The next answer says so.
process.on('unhandledRejection', error => problems.push(`in an earlier step: ${error?.message ?? error}`))
say(`READY http://127.0.0.1:${port}${path} pictures in ${shots}`)
