// Opened for the first time while a deploy goes round: the page is of one version, and the server that's asked for
// its script has the other. achat's own script doesn't run then, so public/start.js has to notice.
import assert from 'node:assert/strict'
import {mkdtempSync, readdirSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import * as playwright from 'playwright'
import {until} from './fixture.mjs'

const [entry] = readdirSync('dist/assets').filter(name => /^index-.+\.js$/.test(name)).map(name => `/assets/${name}`)
/** As the server answered before it said that a file is missing. The browser keeps it for good. */
const sendPageForGood = response => response.writeHead(200, {'content-type': 'text/html', 'cache-control': 'public, max-age=31536000, immutable'}).end(readFileSync('dist/index.html'))

export const run = async ({page, browserName, app, answers, step, shot}) => {
  const signIn = on => on.getByLabel('Server', {exact: true}).waitFor({timeout: 30_000})
  const starts = on => {
    let count = 0
    on.on('request', request => { if (request.isNavigationRequest()) count++ })
    return () => count
  }

  let loaded = starts(page)
  answers.set(entry, null)
  await page.goto(app)
  await until('it to have failed', () => page.evaluate(() => document.readyState === 'complete' && !('runs' in document.getElementById('root').dataset)))
  answers.clear()
  await signIn(page)
  assert.equal(loaded(), 2)
  step('a page whose script is missing at first loads again by itself once it’s there')

  /** In a browser that has never been here. */
  const visit = async () => {
    const profile = mkdtempSync(join(tmpdir(), 'achat-profile-'))
    const context = await playwright[browserName].launchPersistentContext(profile, {viewport: {width: 390, height: 844}})
    const next = await context.newPage()
    loaded = starts(next)
    const leave = async () => {
      await context.close()
      rmSync(profile, {recursive: true, force: true})
    }
    return {next, leave}
  }
  const stuck = await visit()
  answers.set(entry, sendPageForGood)
  await stuck.next.goto(app)
  await until('it to have failed', () => stuck.next.evaluate(() => document.readyState === 'complete' && !('runs' in document.getElementById('root').dataset)))
  answers.clear()
  await signIn(stuck.next)
  assert.equal(loaded(), 2)
  await stuck.next.reload()
  await signIn(stuck.next)
  await stuck.leave()
  step('also where the browser has kept something else as the script for good')

  const broken = await visit()
  await broken.next.addInitScript(() => sessionStorage.setItem('achat.loaded-again', 'yes'))
  answers.set(entry, null)
  await broken.next.goto(app)
  await broken.next.getByText('achat didn’t start.').waitFor()
  await shot('says-so', broken.next)
  await new Promise(resolve => setTimeout(resolve, 3000)) // eslint-disable-line tests/no-waiting -- nothing says that it won’t load once more
  assert.equal(loaded(), 1, 'it doesn’t load again and again')
  await broken.leave()
  step('and when that didn’t help, it says so and leaves it to the person')
}
