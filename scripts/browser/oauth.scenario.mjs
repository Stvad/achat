// Coming back from the server's own sign-in page, which is how matrix.org signs people in. The
// test server has no such page, so its three answers are faked. The tokens and the rest are real.
import assert from 'node:assert/strict'
import {inConversation, openSettings, PASSWORD, post, shotInBothColours} from './fixture.mjs'
import {notePageErrors} from './problems.mjs'

/** Nothing here may reach the real matrix.org. WebKit's requests go around this once a service worker has the page,
 *  so this page gets none. */
const pretendMatrixOrg = async page => {
  await page.addInitScript(() => delete Navigator.prototype.serviceWorker)
  const [server, account] = ['https://matrix-client.matrix.org', 'https://account.matrix.org']
  const json = {
    'https://matrix.org/.well-known/matrix/client': {'m.homeserver': {base_url: server}},
    [`${server}/_matrix/client/v1/auth_metadata`]: {authorization_endpoint: `${account}/authorize`, token_endpoint: `${account}/token`, registration_endpoint: `${account}/register`},
    [`${account}/register`]: {client_id: 'client'},
  }
  await page.route(/^https:/, route => {
    const url = route.request().url()
    if (url.startsWith(`${account}/authorize?`)) return route.fulfill({contentType: 'text/html', body: 'The page of matrix.org'})
    if (!json[url]) return route.abort()
    return route.fulfill({json: json[url], headers: {'access-control-allow-origin': '*', 'access-control-allow-headers': '*'}})
  })
}

const fromTheLiveAddress = async ({context, asLive, problems, shot, step}) => {
  const page = await context.newPage()
  notePageErrors(page, problems)
  await pretendMatrixOrg(page)
  await page.goto(asLive)
  const button = page.getByRole('button', {name: 'Sign in with matrix.org'})
  await button.waitFor()
  assert.equal(await page.getByRole('textbox').count(), 0, 'there’s nothing to type')
  await shotInBothColours(page, name => shot(name, page), 'sign-in')
  await button.click()
  await page.getByText('The page of matrix.org').waitFor()
  assert.equal(new URL(page.url()).searchParams.get('redirect_uri'), `${asLive}/`)
  await page.close()
  step('one button leads to the page of matrix.org, with the rules of the live app')
}

export const run = async ({context, page, app, asLive, gate, homeserver, me, unlock, problems, shot, step}) => {
  await fromTheLiveAddress({context, asLive, problems, shot, step})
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
  await inConversation(page, 'written before achat existed').waitFor()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await (await openSettings(page)).getByText(login.user_id).waitFor()
  step('a sign-in finished on the server’s page is taken over, and lasts')
}
