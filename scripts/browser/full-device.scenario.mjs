// A device with room for one engine, not two. The next one has to take the place of the one before. Only Chromium lets a test say how
// much room there is.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {until} from './fixture.mjs'
import {engine, entry, nextEngine, nextEntry, nextPage, serveNext} from './nextVersion.mjs'

export const everyFewHours = 'which version opens on a full device has random tests (sw-shell.fuzz.test.mjs)'

export const run = async ({page, context, browserName, app, answers, signIn, unlock, step}) => {
  if (browserName !== 'chromium') return step('nothing is tested here')
  const rooms = () => page.getByRole('link', {name: /Secret plans/}).waitFor()
  const running = () => page.evaluate(() => document.querySelector('script[type=module][src]').getAttribute('src').slice('/assets/'.length))
  const open = async () => {
    await page.goto('about:blank')
    await page.goto(`${app}/#/`)
    await rooms()
    return running()
  }
  /** The version that opens without a connection, and the engines that take up room. */
  const kept = () => page.evaluate(async () => {
    const cache = await caches.open('achat-shell-v1')
    const page = await (await cache.match('/'))?.text()
    const paths = (await cache.keys()).map(({url}) => new URL(url).pathname.slice('/assets/'.length))
    return {version: /src="\/assets\/(index-[^"]+)"/.exec(page)?.[1], engines: paths.filter(path => path.startsWith('sable_wasm_bg'))}
  })

  await page.goto(app)
  await signIn()
  await unlock()
  await until('this version to be kept', async () => (await kept()).version === entry)
  const devtools = await context.newCDPSession(page)
  const {usage} = await page.evaluate(() => navigator.storage.estimate())
  await devtools.send('Storage.overrideQuotaForOrigin', {origin: app, quotaSize: usage + 12e6})

  serveNext(answers)
  answers.set('/', nextPage('2099-01-01'))
  assert.equal(await open(), entry)
  await until('it to be noted that there’s no room', () => page.evaluate(async () => !!await (await caches.open('achat-shell-v1')).match('/no-room')))
  assert.deepEqual(await kept(), {version: entry, engines: [engine]})
  step('the version before goes on for as long as it may')

  answers.set('/', nextPage('2000-01-01'))
  assert.equal(await open(), nextEntry)
  await until('the new version to be kept', async () => (await kept()).version === nextEntry)
  assert.deepEqual((await kept()).engines, [nextEngine])
  await context.setOffline(true)
  assert.equal(await open(), nextEntry)
  await context.setOffline(false)
  step('after that the new engine takes its place, and opens without a connection')

  answers.set('/', readFileSync('dist/index.html', 'utf8'))
  // Its engine runs while it's still being written, so it can be the start after this one that knows there's no room beside the other.
  assert.equal(await open(), entry)
  await until('that to be noted', () => page.evaluate(async name => (await (await (await caches.open('achat-shell-v1')).match('/no-room'))?.text())?.includes(name), engine))
  assert.equal(await open(), entry)
  await until('the version from before to be kept again', async () => (await kept()).version === entry)
  assert.deepEqual((await kept()).engines, [engine])
  await context.setOffline(true)
  assert.equal(await open(), entry)
  await context.setOffline(false)
  step('and when the new one is taken back, the one from before does the same')
}
