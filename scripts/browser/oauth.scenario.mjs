// Coming back from the server's own sign-in page, which is how matrix.org signs people in. The
// test server has no such page, so its three answers are faked. The tokens and the rest are real.
import assert from 'node:assert/strict'
import {openSettings, PASSWORD, post} from './fixture.mjs'

export const run = async ({page, app, gate, homeserver, me, unlock, step}) => {
  const login = await (await post(`${homeserver}/_matrix/client/v3/login`, null,
    {type: 'm.login.password', identifier: {type: 'm.id.user', user: me}, password: PASSWORD})).json()
  await page.goto(app)
  await page.evaluate(({homeserver, accessToken}) => {
    localStorage.setItem('achat.oauth-pending', JSON.stringify({
      state: 'mine', homeserver, tokenEndpoint: 'https://auth.test/token', clientId: 'client', deviceId: 'unused', verifier: 'verifier',
    }))
    sessionStorage.setItem('test.access-token', accessToken)
  }, {homeserver: gate.url, accessToken: login.access_token})
  await page.addInitScript(() => {
    const real = window.fetch
    window.fetch = async (url, init) => (String(url) === 'https://auth.test/token'
      ? Response.json({access_token: sessionStorage.getItem('test.access-token'), refresh_token: 'refresh'}) : real(url, init))
  })
  await page.goto('about:blank')
  await page.goto(`${app}/#state=mine&code=one-time`)
  await page.getByRole('link', {name: /Secret plans/}).waitFor()
  assert.equal(new URL(page.url()).hash, '', 'the code must leave the address bar')
  assert.equal(await page.evaluate(() => localStorage.getItem('achat.oauth-pending')), null)
  await unlock()
  await page.reload()
  await page.getByRole('link', {name: /Secret plans/}).click()
  await page.getByRole('main').getByRole('listitem').getByText('written before achat existed').waitFor()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await (await openSettings(page)).getByText(login.user_id).waitFor()
  step('a sign-in finished on the server’s page is taken over, and lasts')
}
