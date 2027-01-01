// Something in the engine opens the login just as signing out ends it. If a page ends a worker that hasn't heard yet that a database is open, WebKit
// keeps it open for nobody until that tab is closed. Nothing could delete it then, and signing out would fail.
import assert from 'node:assert/strict'
import {signOut} from './fixture.mjs'

/** From when it's told to end, there's always one under way. */
const LATE = `
  addEventListener('message', ({data}) => {
    const again = () => {
      indexedDB.open('achat-session').onsuccess = ({target}) => {
        target.result.close()
        again()
      }
    }
    if (data.request?.kind === 'shutdown') again()
  });
`

export const browsers = ['webkit']

export const prepare = context => context.addInitScript(() => delete Navigator.prototype.serviceWorker) // what passes through one can't be changed from here

export const run = async ({page, app, context, signIn, unlock, step}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await context.route(/\/assets\/worker-[^/]*\.js$/, async route => {
    const answer = await route.fetch()
    await route.fulfill({response: answer, body: LATE + await answer.text()})
  }, {times: 1})
  await page.reload()
  await page.getByRole('link', {name: /Secret plans/}).waitFor()
  await signOut(page)
  const left = await page.evaluate(async () => (await indexedDB.databases()).map(({name}) => name))
  assert.deepEqual(left, ['achat-session'], 'only an empty place for the next login')
  step('signing out erases everything, also if the engine opens its login at the last moment')
}
