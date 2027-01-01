// What a deploy does to an achat that's here already. It can take away a part that the open one hasn't loaded yet. A new engine takes a while to
// load, and meanwhile the version before runs on. It can be taken back again, also where there's no room for two. And on a first visit achat says
// how far it is.
import assert from 'node:assert/strict'
import {mkdtempSync, readdirSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import * as playwright from 'playwright'
import {openRoom, sendVoice, until} from './fixture.mjs'
import {engine, entry, nextEngine, nextEntry, nextPage, serveNext} from './nextVersion.mjs'

export const everyFewHours = 'which version opens, and that no older engine follows a newer one, has random tests (sw-shell.fuzz.test.mjs)'

const files = readdirSync('dist/assets')
const only = (what, matches) => {
  const [file, ...others] = files.filter(matches)
  assert.ok(file && !others.length, `there must be one ${what}`)
  return `/assets/${file}`
}
/** Without a graphics chip the real package won't start, so this does what that does first: it loads its worker. */
const packageWith = worker => `
  export const checkSupport = async () => ({supported: true, executionProfile: {precision: 'fp16'}, audioDecoding: {available: true}})
  export const getModelCacheInfo = async () => ({assetCount: 33, sizeBytes: 405_363_502})
  export const createTranscriber = () => ({
    loadCachedModel: async () => true,
    transcribe: () => new Promise((_, fail) => {
      new Worker('${worker}', {type: 'module'}).onerror = () => fail(new Error('The worker couldn’t start.'))
    }),
    dispose: () => {},
  })`

export const prepare = context => context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'gpu', {value: {}, configurable: true}))

/** An open achat asks for something that a deploy has taken away. */
const loseAPart = async ({page, answers, bob, roomId, step, shot}) => {
  const worker = only('worker for transcribing', name => name.startsWith('worker-entry-'))
  answers.set(only('package for transcribing', name => name.endsWith('.js') && /\bas createTranscriber\b/.test(readFileSync(join('dist/assets', name), 'utf8'))), packageWith(worker))
  await page.waitForFunction(() => navigator.serviceWorker.controller)
  await openRoom(page, /Secret plans/)
  await sendVoice(bob, roomId)
  const transcribe = page.getByRole('button', {name: 'Transcribe'})
  await transcribe.waitFor()

  answers.set('/', readFileSync('dist/index.html', 'utf8').replace(entry, 'index-newer.js'))
  answers.set(worker, null)
  await transcribe.click()
  await page.getByRole('alert').getByText('The worker couldn’t start.').waitFor()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await page.getByText('A new version is ready.').waitFor()
  await until('the rooms to be drawn', async () => (await page.locator('.rooms').innerText()).includes('Secret plans'))
  await shot('offered')
  step('transcribing says when a deploy took away what it needs, and achat offers the new version')

  answers.clear()
  await page.getByRole('button', {name: 'Reload'}).click()
  await page.getByText('A new version is ready.').waitFor({state: 'detached'})
  await page.getByRole('link', {name: /Secret plans/}).waitFor()
  step('and reloading ends the offer, still signed in')
}

/** With room for one engine, not two. The one that's out takes the place of the one that was taken back. Only Chromium lets a test say how much room there is. */
const takeBack = async ({page, context, app, answers, step}, {rooms, running}) => {
  /** The version that opens without a connection, and the engines that take up room. */
  const kept = () => page.evaluate(async () => {
    const cache = await caches.open('achat-shell-v1')
    const page = await (await cache.match('/'))?.text()
    const paths = (await cache.keys()).map(({url}) => new URL(url).pathname.slice('/assets/'.length))
    return {version: /src="\/assets\/(index-[^"]+)"/.exec(page)?.[1], engines: paths.filter(path => path.startsWith('sable_wasm_bg'))}
  })
  const open = async () => {
    await page.goto('about:blank')
    await page.goto(`${app}/#/`)
    await rooms(page)
    return running()
  }
  await until('only the new engine to be here', async () => (await kept()).engines.join() === nextEngine)
  const devtools = await context.newCDPSession(page)
  const {usage} = await page.evaluate(() => navigator.storage.estimate())
  await devtools.send('Storage.overrideQuotaForOrigin', {origin: app, quotaSize: usage + 12e6})

  answers.set('/', readFileSync('dist/index.html', 'utf8'))
  // Its engine runs while it's still being written, so it can be the start after this one that knows there's no room beside the other.
  assert.equal(await open(), entry)
  await until('it to be noted that there’s no room', () => page.evaluate(async name => (await (await (await caches.open('achat-shell-v1')).match('/no-room'))?.text())?.includes(name), engine))
  assert.equal(await open(), entry)
  await until('the version from before to be kept again', async () => (await kept()).version === entry)
  assert.deepEqual((await kept()).engines, [engine])
  await context.setOffline(true)
  assert.equal(await open(), entry)
  await context.setOffline(false)
  step('when the new engine is taken back and there’s no room for both, the one from before takes its place, and opens without a connection')
}

export const run = async world => {
  const {page, browserName, app, gate, answers, signIn, unlock, step, shot} = world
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
  await loseAPart(world)
  const isKept = name => page.evaluate(async name => (await (await (await caches.open('achat-shell-v1')).match('/'))?.text())?.includes(name), name)
  await until('this version to be kept', () => isKept(entry))
  const device = gate.token

  const slow = inHalves()
  serveNext(answers)
  answers.set(`/assets/${nextEngine}`, slow.send)
  answers.set('/', nextPage('2099-01-01'))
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
  assert.deepEqual([gate.token, await page.getByRole('button', {name: 'Enter recovery key'}).count(), asked.length], [device, 0, 1], 'a second question would mean that the engine that came isn’t used')
  step('once all of it is here, achat offers it, and it starts from what has come')

  if (browserName === 'chromium') await takeBack(world, {rooms, running})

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
  await first.getByLabel('Server', {exact: true}).waitFor()
  await context.close()
  rmSync(profile, {recursive: true, force: true})
  step('a first visit says how much of achat has come')
}
