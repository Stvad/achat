// The preview of a link that somebody sends: that the worker which looks at the page may do that under the rules it's served with, and that the picture
// arrives encrypted. What's read of a page, and when, has fast tests (src/features/linkPreviews).
import assert from 'node:assert/strict'
import {decrypted, eventsIn, inConversation, openRoom, shotInBothColours, sky, until} from './fixture.mjs'

/** In WebKit the requests of a worker can't be answered here, and would reach a real site. */
export const browsers = ['chromium']

const LINK = 'https://example.org/lakes'

export const run = async ({page, app, bob, roomId, signIn, unlock, step, shot}) => {
  const picture = Buffer.from(await sky(page, 20))
  const asked = []
  const open = {'access-control-allow-origin': '*'}
  const pages = {
    '/lakes': {contentType: 'text/html', headers: open, body: '<title>no</title><meta property="og:title" content="The ten quietest lakes"><meta property="og:description" content="We went to all of them in one summer."><meta property="og:image" content="/lake.png">'},
    '/lake.png': {contentType: 'image/png', headers: open, body: picture},
  }
  await page.context().route('https://example.org/**', route => {
    const {pathname} = new URL(route.request().url())
    asked.push({pathname, headers: route.request().headers()})
    // As when a site doesn't let others read it. Playwright would allow it in its name if it was answered without saying so.
    return pages[pathname] ? route.fulfill(pages[pathname]) : route.abort()
  })
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const box = page.getByPlaceholder('Message')
  const card = page.locator('.own-link-card')
  const paste = async text => {
    await box.focus()
    await page.evaluate(words => document.execCommand('insertText', false, words), text)
  }
  const sent = body => until(`“${body}” to arrive`, () => eventsIn(bob, roomId).map(event => event.getContent()).find(content => content.body === body))

  await paste(`look ${LINK}`)
  await card.getByText('The ten quietest lakes').waitFor()
  await until('its picture', () => card.locator('img').evaluateAll(all => all.length === 1 && all[0].naturalWidth > 0))
  assert.deepEqual(asked.map(({pathname}) => pathname), ['/lakes', '/lake.png'])
  for (const {headers} of asked) assert.deepEqual([headers.cookie, headers.referer, headers.authorization], [undefined, undefined, undefined])
  step('a link that’s pasted gets a card, by a worker that may ask its site')

  for (const width of [360, 1200]) {
    await page.setViewportSize({width, height: 800})
    await inConversation(page, 'written before achat existed').waitFor()
    await card.locator('img').waitFor()
    await shotInBothColours(page, shot, `above-${width}`)
  }

  await page.locator('.own-link-card[aria-busy=false]').waitFor() // its picture is on the server
  await page.getByRole('button', {name: 'Send', exact: true}).click()
  const {'m.url_previews': [preview]} = await sent(`look ${LINK}`)
  assert.deepEqual([preview['matrix:matched_url'], preview['og:title'], preview['og:description'], preview['og:image']], [LINK, 'The ten quietest lakes', 'We went to all of them in one summer.', undefined])
  const small = await decrypted(bob, preview['matrix:image:encrypted'])
  assert.deepEqual([...small.subarray(0, 3)], [0xFF, 0xD8, 0xFF], 'drawn again as a JPEG')
  await page.locator('.message .link-card', {hasText: 'The ten quietest lakes'}).waitFor()
  assert.equal(await card.count(), 0)
  step('it goes along, with its picture encrypted')

  await paste('https://example.org/closed ')
  await until('the site to be asked', () => asked.some(({pathname}) => pathname === '/closed'))
  await page.getByRole('button', {name: 'Send', exact: true}).click()
  assert.equal((await sent('https://example.org/closed'))['m.url_previews'], undefined)
  assert.equal(await card.count(), 0)
  step('a site that lets nobody read it changes nothing')
}
