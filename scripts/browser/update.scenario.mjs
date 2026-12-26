// An achat that stays open while a deploy takes away a part of it that it hasn't got yet.
import assert from 'node:assert/strict'
import {readdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {openRoom, sendVoice, until} from './fixture.mjs'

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

export const run = async ({page, browserName, app, answers, problems, bob, roomId, signIn, unlock, step, shot}) => {
  const worker = only('worker for transcribing', name => name.startsWith('worker-entry-'))
  answers.set(only('package for transcribing', name => name.endsWith('.js') && /\bas createTranscriber\b/.test(readFileSync(join('dist/assets', name), 'utf8'))), packageWith(worker))
  answers.set(worker, null) // before the service worker can keep it
  await page.goto(app)
  await signIn()
  await unlock()
  await page.waitForFunction(() => navigator.serviceWorker.controller)
  await openRoom(page, /Secret plans/)
  await sendVoice(bob, roomId)
  const transcribe = page.getByRole('button', {name: 'Transcribe'})
  await transcribe.waitFor()

  const own = await page.evaluate(() => document.querySelector('script[type=module][src]').getAttribute('src'))
  answers.set('/', readFileSync('dist/index.html', 'utf8').replace(own, '/assets/index-newer.js'))
  await transcribe.click()
  await page.getByRole('alert').getByText('The worker couldn’t start.').waitFor()
  // WebKit reads the page it gets as if it were the script.
  if (browserName === 'webkit') await until('its complaint', () => problems.length === 1 && problems[0].includes('Unexpected token \'<\'') && problems.pop())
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
