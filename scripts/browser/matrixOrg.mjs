// The first half of signing in on matrix.org, which sends people to a page of its own. The test server has none, so its answers are made up.
import assert from 'node:assert/strict'
import {shotInBothColours} from './fixture.mjs'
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
/** Up to where the person leaves achat. With the login itself, `signInWithTokens` goes on from there. */
export const toThePageForSigningIn = async ({context, asLive, problems, shot, step}) => {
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
