#!/usr/bin/env node
// The page for merging (merge/page/) in Chromium, with a passkey that Chromium keeps itself, and the
// real code that checks it. What merging does is in worker/claude/button.test.ts.
//   node scripts/merge-test.mjs [--shots <dir>]
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {join} from 'node:path'
import {parseArgs} from 'node:util'
import {chromium} from 'playwright'
import {createServer as createVite} from 'vite'
import {until} from './local-worker.mjs'

const {shots} = parseArgs({options: {shots: {type: 'string'}}}).values
const step = text => console.log(`merge-test: ${text}`)
// What stands under `/*`, which the app's page gets.
const APP_HEADERS = Object.fromEntries(readFileSync('public/_headers', 'utf8').split('\n\n')[0].split('\n').slice(1).map(line => line.trim().split(/: (.*)/)))
const ASSETS = {'page.txt': ['index.html', 'text/plain'], 'page.js': ['page.js', 'text/javascript'], 'page.css': ['page.css', 'text/css']} // as vite.config.ts makes them
const APPROVED = {pull: 7, sha: 'aaa', changes: 'c', words: 'w'}
const CHANGE = {
  commit: 'aaa', since: Date.parse('2026-12-26T20:15:00'), version: 'one',
  title: 'Show the weekday <b>beside</b> each date', what: 'Dates in a chat say which day of the week it was.\n\n- also in search', notTested: 'A real iPhone.',
  files: [{path: 'src/app/dates.ts', added: 3, removed: 1}, {path: 'worker/reminders.ts', added: 12, removed: 0}], parts: ['the server part, which also decides what gets merged'], review: null, problem: null, isRunning: false, isApproved: false,
}

const vite = await createVite({configFile: false, server: {middlewareMode: true, ws: false}, appType: 'custom', optimizeDeps: {noDiscovery: true}, logLevel: 'error'})
const {hashOf, INVITED, workOnLeft} = await vite.ssrLoadModule('/merge/door.ts')
const {serve} = await vite.ssrLoadModule('/merge/serve.ts')
const {createTestDatabase} = await vite.ssrLoadModule('/worker/database.testing.ts')

/** `merging`: what merging waits for. */
const world = {merged: [], told: [], refused: [], change: CHANGE, state: 'open', problem: null, late: 0, merging: null}
const {db} = createTestDatabase()
const main = {
  show: async pull => (pull === 7 ? {view: {state: world.state, change: world.change}, approve: world.state === 'open' && world.change && !world.change.problem ? {...APPROVED, sha: world.change.commit} : null} : null),
  merge: async (approved, {name}) => {
    await world.merging
    if (world.problem) return world.problem
    if (world.change?.isRunning) {
      world.change = {...world.change, isApproved: true}
      return null
    }
    world.merged.push([approved, name])
    world.state = 'merged'
    return null
  },
  tell: async (_, words) => void world.told.push(words),
  refused: async ({pull}, _, why) => void world.refused.push([pull, why]),
}
const door = () => ({page, db, main, now: Date.now() + world.late, later: () => {}})
const everyMinute = async () => {
  world.late += 60_000
  return workOnLeft(door())
}
const assets = {fetch: async url => {
  const [file, type] = ASSETS[url.split('/').at(-1)]
  return new Response(readFileSync(join('merge/page', file)), {headers: {'content-type': type}})
}}
const server = createServer(async (request, response) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  if (`http://${request.headers.host}` !== origin) return response.writeHead(200, {...APP_HEADERS, 'content-type': 'text/html'})
    .end(`<!doctype html><title>achat</title><a href="${page}7" target="_blank" rel="noreferrer noopener">the link</a>`)
  const {method, headers} = request
  const answer = await serve(door(), request.url.slice(1), new Request(`${origin}${request.url}`, {method, headers, ...(method === 'POST' && {body: Buffer.concat(chunks)})}), assets)
  response.writeHead(answer.status, Object.fromEntries(answer.headers)).end(Buffer.from(await answer.arrayBuffer()))
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
// Two names side by side, as at Cloudflare.
const [origin, achat] = ['merge', 'achat'].map(name => `http://${name}.friends.localhost:${server.address().port}`)
const page = `${origin}/`

const browser = await chromium.launch()
const problems = []
/** A phone of its own, whose finger is always the right one until `refuse`. */
const openPhone = async (options = {}) => {
  const context = await browser.newContext({viewport: {width: 390, height: 844}, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)', ...options})
  const tab = await context.newPage()
  tab.on('pageerror', error => problems.push(String(error)))
  tab.on('console', message => message.type() === 'error' && !/status of 4\d\d/.test(message.text()) && problems.push(message.text()))
  tab.on('dialog', dialog => dialog.accept())
  const devtools = await context.newCDPSession(tab)
  await devtools.send('WebAuthn.enable')
  const {authenticatorId} = await devtools.send('WebAuthn.addVirtualAuthenticator', {options: {
    protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true}})
  return {tab, press: async name => {
    // A button for merging works only once it can be seen.
    await tab.getByRole('button', {name}).scrollIntoViewIfNeeded()
    await tab.getByRole('button', {name}).click()
  }, reads: text => tab.getByText(text).first().waitFor({timeout: 10_000}),
    refuse: isRefused => devtools.send('WebAuthn.setUserVerified', {authenticatorId, isUserVerified: !isRefused})}
}
const shoot = async ({tab}, name) => shots && void await tab.screenshot({path: join(shots, `merge-${name}.png`), fullPage: true})

const run = async () => {
  const code = 'a-code-from-the-mac'
  await db.prepare('INSERT INTO merge_invitations VALUES (?, ?)').bind(await hashOf(code), Date.now() + INVITED).run()
  const phone = await openPhone()
  await phone.tab.goto(`${page}7`)
  await phone.reads('Show the weekday <b>beside</b> each date')
  await phone.reads('only on this page')
  await phone.reads(/last changed on Dec 26, 2026, 8:15/)
  await phone.reads('the server part, which also decides')
  await phone.reads(/^Look closely: it changes$/)
  await shoot(phone, 'change')
  await phone.press('Merge #7')
  await phone.reads('no passkey for this page yet')
  assert.deepEqual(world.merged, [])
  step('anyone can read what a pull request changes, and a device without a passkey merges nothing')

  await phone.tab.goto(`${page}add#${code}`)
  await phone.press('Make a passkey')
  await phone.reads('This device can merge now')
  assert.equal(new URL(phone.tab.url()).hash, '')
  assert.deepEqual(world.told, [`A new device can merge now: iPhone. If that wasn’t you, remove it here: ${page}devices`])
  const stranger = await openPhone()
  await stranger.tab.goto(`${page}add#${code}`)
  await stranger.reads('This link was used')
  step('the link from the Mac lets in one device, and the chat hears of it')

  await phone.tab.goto(`${page}7`)
  await phone.reads('Show the weekday')
  await phone.refuse(true)
  await phone.press('Merge #7')
  await phone.reads('Nothing was done')
  await phone.refuse(false)
  world.problem = 'It has changed since you opened this page, so I didn’t merge it.'
  await phone.press('Merge #7')
  await phone.reads('so I didn’t merge it')
  assert.deepEqual(world.merged, [])
  world.problem = null
  step('nothing is merged without the right finger, or if it changed, and the page says why')

  // Closed, and opened again from the chat. Meanwhile there's another commit that looks the same.
  await phone.tab.evaluate(() => sessionStorage.clear())
  await phone.tab.goto('about:blank')
  world.change = {...CHANGE, commit: 'bbb', version: 'two'}
  await phone.tab.goto(`${page}7`)
  await phone.reads('It has changed since you opened this.')
  await phone.tab.reload()
  await phone.reads('Show the weekday')
  assert.equal(await phone.tab.locator('#said').textContent(), '')
  world.change = CHANGE
  await phone.tab.reload()
  await phone.reads('It has changed since you opened this.')
  step('a page that’s opened again says so if there’s something new to read')

  await phone.tab.clock.install()
  await phone.tab.goto(`${page}7`)
  await phone.reads('Show the weekday')
  // Other code, though all that the page shows of it is the same.
  world.change = {...CHANGE, commit: 'bbb', version: 'two'}
  world.late = 6 * 60_000
  await phone.tab.clock.fastForward(6 * 60_000)
  await phone.press('Merge #7')
  await phone.reads('It has changed since you opened this.')
  assert.match(await phone.tab.getByRole('link', {name: /GitHub/}).getAttribute('href'), /pull\/7\/files\/bbb$/)
  assert.deepEqual(world.merged, [])
  world.change = {...world.change, commit: 'ccc', version: 'three'}
  world.late *= 2
  await phone.tab.clock.fastForward(6 * 60_000)
  await phone.tab.locator('#said').evaluate(element => { element.textContent = '' })
  await phone.tab.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await phone.reads('It has changed since you opened this.')
  // Coming back to the page and pressing at once: both load it anew, and the first hides the change from the second.
  world.change = {...world.change, commit: 'ddd', version: 'four'}
  world.late += 6 * 60_000
  await phone.tab.clock.fastForward(6 * 60_000)
  await phone.tab.locator('#said').evaluate(element => { element.textContent = '' })
  await phone.tab.locator('.act button').scrollIntoViewIfNeeded()
  await phone.tab.locator('.act button[aria-disabled=false]').waitFor()
  await phone.tab.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
    document.querySelector('.act button').click()
  })
  await phone.reads('It has changed since you opened this.')
  await phone.tab.waitForLoadState('networkidle')
  assert.deepEqual(world.merged, [])
  world.change = {...world.change, commit: 'bbb', version: 'two'}
  world.problem = 'So I didn’t.'
  await phone.press('Merge #7')
  await phone.reads('So I didn’t. It has changed')
  world.problem = null
  world.late += 6 * 60_000
  await phone.tab.clock.fastForward(6 * 60_000)
  await phone.press('Merge #7')
  await phone.reads('Merged. The chat shows')
  await phone.reads('This is merged.')
  await phone.reads('Dates in a chat say which day')
  await phone.reads('A real iPhone.')
  await phone.reads('src/app/dates.ts')
  await phone.reads(/^It changed$/)
  assert.equal(await phone.tab.getByRole('button', {name: /^Merge/}).count(), 0)
  await shoot(phone, 'merged')
  await phone.tab.reload()
  await phone.reads('This is merged.')
  const says = words => phone.tab.waitForFunction(text => document.querySelector('#said').textContent === text, words, {timeout: 10_000})
  await says('')
  await phone.tab.evaluate(() => localStorage.setItem('read-7', 'one'))
  await phone.tab.reload()
  await says('This is merged, but it had changed since you last read it here.')
  assert.deepEqual(world.merged, [[{...APPROVED, sha: 'bbb'}, 'iPhone']])
  step('a page that was open for long shows what changed before it merges, and merges what it shows')

  const [{change}, comeBack] = [world, () => phone.tab.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))]
  const mergedElsewhere = async (how, over = {}) => {
    Object.assign(world, {state: 'open', change})
    await phone.tab.goto(`${page}7`)
    await phone.tab.locator('.act').waitFor()
    Object.assign(world, {state: 'merged', change: {...change, ...over}})
    world.late += 6 * 60_000
    await phone.tab.clock.fastForward(6 * 60_000)
    await how()
  }
  await mergedElsewhere(comeBack)
  await says('This is merged.')
  await mergedElsewhere(() => phone.press('Merge #7'))
  await says('This is merged.')
  await mergedElsewhere(comeBack, {commit: 'eee', version: 'five'})
  await says('This is merged, but it had changed since you last read it here.')
  // It's merged, but the answer to that gets lost.
  Object.assign(world, {state: 'open', change})
  await phone.tab.goto(`${page}7`)
  await phone.tab.route('**/act', async route => {
    world.state = 'merged'
    await route.abort()
  })
  await phone.press('Merge #7')
  await says('This is merged.')
  await phone.tab.unroute('**/act')
  // Or it goes on, and only the answer that it does gets lost.
  Object.assign(world, {state: 'open', change})
  await phone.tab.goto(`${page}7`)
  await phone.tab.route('**/act', async route => {
    await route.fetch()
    await route.abort()
  })
  await phone.press('Merge #7')
  await says('Merged. The chat shows when it’s live.')
  await phone.tab.unroute('**/act')
  world.merged.pop() // counted below
  Object.assign(world, {state: 'merged', change})
  step('what was merged can still be read, and the page says so where the button was')

  const address = `${page}7`
  const ON_ITS_WAY = 'It’s on its way. You can close this page. If it doesn’t work out, the chat says so.'
  /** The owner opens the page in a tab of its own and approves it, and merging takes until `go`. */
  const begin = async problem => {
    const {promise, resolve: go} = Promise.withResolvers()
    Object.assign(world, {state: 'open', change, problem, merging: promise, refused: []})
    await phone.tab.goto(address)
    await phone.tab.evaluate(() => {
      const {fetch} = window
      window.fetch = (path, init) => fetch(path, {...init, signal: path === 'act' && !init.keepalive ? AbortSignal.abort() : null}) // as if the page were closed right then
    })
    await phone.press('Merge #7')
    return go
  }
  const count = world.merged.length
  const stay = await begin(null)
  await says(ON_ITS_WAY)
  assert.equal(await phone.tab.getByRole('button', {name: 'Merge #7'}).isDisabled(), true)
  await shoot(phone, 'on-its-way')
  // Opened once more, beside it: there's nothing to press, and it notices when it's done.
  const beside = await phone.tab.context().newPage()
  await beside.goto(address)
  await beside.getByText('You approved this, and it’s being merged.').waitFor()
  assert.equal(await beside.getByRole('button', {name: 'Merge #7'}).count(), 0)
  assert.equal(world.merged.length, count)
  stay()
  await says('Merged. The chat shows when it’s live.')
  await beside.getByText('Merged. The chat shows when it’s live.').waitFor()
  await beside.close()
  step('the page says at once that it’s on its way, and how it ended to whoever stays')

  const leave = await begin(null)
  await says(ON_ITS_WAY)
  await phone.tab.goto('about:blank')
  leave()
  await until('the merge without the page', () => world.merged.length === count + 2)
  step('it goes on when the page is closed')

  const fail = await begin('It has changed.')
  fail()
  await says('It has changed.')
  await until('the note that it was read', async () => (await db.prepare('SELECT 1 FROM merge_used WHERE words IS NOT NULL AND heard_at IS NULL').first()) === null)
  await everyMinute()
  assert.deepEqual(world.refused, [])
  const failLater = await begin('It has changed.')
  await says(ON_ITS_WAY)
  await phone.tab.goto('about:blank')
  failLater()
  await until('the end of that', async () => (await db.prepare('SELECT 1 FROM merge_used WHERE approved IS NOT NULL AND ended_at IS NULL').first()) === null)
  await everyMinute()
  await everyMinute()
  assert.deepEqual(world.refused, [[7, 'It has changed.']])
  world.merged.length = count
  Object.assign(world, {state: 'merged', change, problem: null, merging: null})
  step('why it wasn’t merged is on the page for whoever stays, and else in the chat, once')

  const mac = await openPhone({viewport: {width: 900, height: 700}, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', colorScheme: 'dark'})
  await phone.tab.goto(`${page}devices`)
  await phone.press('Show them')
  await phone.reads('iPhone, the one you just used')
  await phone.press('Let another device in')
  const link = await phone.tab.getByText(`${page}add#`).textContent()
  await shoot(phone, 'devices')
  await mac.tab.goto(link)
  await shoot(mac, 'add')
  await mac.press('Make a passkey')
  await mac.reads('This device can merge now')
  await mac.tab.goto(`${page}devices`)
  await mac.press('Show them')
  await mac.reads('Mac, the one you just used')
  await mac.tab.clock.install()
  await mac.tab.reload()
  await mac.press('Show them')
  await mac.reads('Mac, the one you just used')
  await mac.tab.clock.fastForward(5 * 60_000)
  world.late += 5 * 60_000
  await mac.press('Let another device in')
  await mac.reads('Please show them again')
  await mac.press('Show them')
  await mac.tab.getByRole('listitem').filter({hasText: 'iPhone'}).getByRole('button', {name: 'Remove'}).click()
  await mac.tab.getByRole('listitem').filter({hasText: 'iPhone'}).waitFor({state: 'detached'})
  assert.equal(world.told.at(-1), 'One of your devices can no longer merge: iPhone. Mac removed it.')
  Object.assign(world, {state: 'open', change: CHANGE})
  await phone.tab.goto(`${page}7`)
  await phone.press('Merge #7')
  await phone.reads('isn’t one of those')
  assert.equal(world.merged.length, 1)
  step('a device can let in another and remove one, which then merges nothing')

  await phone.tab.goto(achat)
  const opening = phone.tab.context().waitForEvent('page')
  await phone.tab.getByRole('link').click()
  const sheet = await opening
  await sheet.getByRole('heading', {level: 1, name: 'Show the weekday'}).waitFor()
  // It can be gone before the click is reported.
  await Promise.all([sheet.waitForEvent('close'), sheet.getByRole('button', {name: 'Back to achat'}).click().catch(() => {})])
  assert.equal(phone.tab.url(), `${achat}/`)
  await phone.tab.goto(`${page}7`)
  await phone.tab.getByRole('link', {name: 'Devices that may merge'}).click()
  await phone.tab.locator('#said').evaluate(element => { element.textContent = 'something to read' })
  await phone.press('Back to achat')
  await phone.reads('It can’t close itself here')
  await phone.reads('something to read')
  step('it opens beside achat, and “Back to achat” closes it, or says that it can’t')

  const seen = await openPhone({viewport: {width: 390, height: 420}})
  const merge = seen.tab.getByRole('button', {name: 'Merge #7'})
  const atButton = seen.tab.locator('.act')
  /** Opens it from achat with a link to the words on the button. */
  const jump = async () => {
    await seen.tab.goto(achat)
    await seen.tab.getByRole('link').evaluate(link => { link.href += '#:~:text=Merge%20%237' })
    const opening = seen.tab.context().waitForEvent('page')
    await seen.tab.getByRole('link').click()
    return opening
  }
  const stays = await jump()
  await stays.getByRole('button', {name: 'Merge #7'}).waitFor()
  // The same without the header, so that we know when the browser has gone to those words.
  await seen.tab.context().route(`${page}7`, async route => {
    const response = await route.fetch()
    await route.fulfill({response, headers: {...response.headers(), 'document-policy': ''}})
  })
  const goes = await jump()
  await goes.waitForFunction(() => scrollY > 0)
  assert.equal(await stays.evaluate(() => scrollY), 0)
  await Promise.all([goes.close(), stays.close()])
  await seen.tab.context().unrouteAll()
  step('it opens at the top, whatever the link says')

  /** Stops the page's time, so that it only passes when we say so. */
  await seen.tab.clock.install()
  await seen.tab.goto(`${page}7`)
  await atButton.waitFor()
  await seen.tab.clock.pauseAt(Date.now() + 60 * 60_000)
  const wait = ms => seen.tab.clock.runFor(ms)
  const settle = () => seen.tab.evaluate(() => new Promise(resolve => { const observer = new IntersectionObserver(() => { observer.disconnect(); resolve() }); observer.observe(document.body) }))
  const scroll = async to => {
    await seen.tab.evaluate(top => scrollTo(0, top), to)
    await settle()
  }
  const focus = hasFocus => seen.tab.evaluate(has => {
    document.hasFocus = () => has
    dispatchEvent(new Event(has ? 'focus' : 'blur'))
  }, hasFocus)
  const merges = world.merged.length
  const height = await atButton.evaluate(element => element.offsetHeight + 2) // just enough
  await seen.tab.setViewportSize({width: 390, height})
  await scroll(0)
  await wait(5000)
  assert.equal(await merge.isDisabled(), true, 'it isn’t in view')
  const showOnlyButton = async () => {
    await scroll(await merge.evaluate(element => element.getBoundingClientRect().top + scrollY - 10))
    assert.ok(await merge.evaluate(element => element.getBoundingClientRect().top < 20))
    await wait(5000)
    assert.equal(await merge.isDisabled(), true, 'only the button is in view')
  }
  await showOnlyButton()
  await scroll(await atButton.evaluate(element => element.getBoundingClientRect().top + scrollY - 1))
  assert.match(await atButton.innerText(), /^#7: Show the weekday <b>beside<\/b> each date\n+Look closely: it changes the server part, which also decides[^]*\nMerge #7/)
  await wait(900)
  assert.equal(await merge.isDisabled(), true, 'not for long enough')
  // With a keyboard or a screen reader: it can be reached and says why it waits, and pressing it does nothing yet.
  await merge.focus()
  assert.match(await merge.ariaSnapshot(), /button "Merge #7" \[disabled\]/)
  await seen.tab.getByRole('button', {name: 'Merge #7', description: 'It works once all of this has been in view for a second.'}).waitFor()
  // Whatever the button does begins with taking away what was said.
  await seen.tab.locator('#said').evaluate(element => { element.textContent = 'said before' })
  await seen.tab.keyboard.press('Enter')
  await merge.evaluate(element => element.click())
  // Nor does a key that's held down until it works.
  await seen.tab.keyboard.down('Enter')
  await wait(1100)
  assert.equal(await merge.isDisabled(), false)
  await seen.tab.keyboard.down('Enter')
  await seen.tab.keyboard.up('Enter')
  assert.equal(await seen.tab.locator('#said').textContent(), 'said before')
  // A press counts only if it begins when the button is ready.
  const middle = await merge.boundingBox().then(({x, y, width, height}) => [x + width / 2, y + height / 2])
  await seen.tab.mouse.move(...middle)
  for (const [how, press, release] of [['mouse', () => seen.tab.mouse.down(), () => seen.tab.mouse.up()], ['space', () => seen.tab.keyboard.down('Space'), () => seen.tab.keyboard.up('Space')]]) {
    const saysNothing = async () => await seen.tab.locator('#said').textContent() === ''
    await focus(false)
    await focus(true)
    await merge.focus()
    await seen.tab.locator('#said').evaluate(element => { element.textContent = 'said before' })
    await press()
    await wait(1100)
    assert.equal(await merge.isDisabled(), false)
    await release()
    assert.equal(await saysNothing(), false, `${how}: it began too early`)
    await press()
    await release()
    assert.equal(await saysNothing(), true, `${how}: the next one counts`)
    await seen.reads('no passkey for this page yet')
  }
  await focus(false)
  await wait(5000)
  assert.equal(await merge.isDisabled(), true, 'another window has the focus')
  await focus(true)
  await wait(900)
  assert.equal(await merge.isDisabled(), true, 'it begins anew with the focus')
  await wait(200)
  assert.equal(await merge.isDisabled(), false)
  await focus(false)
  await focus(true)
  assert.equal(await merge.isDisabled(), true, 'and each time')
  await wait(1100)
  assert.equal(await merge.isDisabled(), false)
  await showOnlyButton()
  const {x, y} = await merge.boundingBox()
  await seen.tab.mouse.click(x + 20, y + 5)
  await settle()
  await wait(900)
  assert.equal(await merge.isDisabled(), true, 'the tap only brought it into view')
  await wait(200)
  assert.equal(await merge.isDisabled(), false)
  assert.equal(world.merged.length, merges)
  await seen.tab.setViewportSize({width: 390, height: 100}) // too small also for the shorter words, whatever the font
  await seen.reads('This window is too small to show what you’d merge')
  assert.equal(await merge.count(), 0)
  await shoot(seen, 'small')
  await seen.tab.setViewportSize({width: 390, height})
  await merge.waitFor()
  await scroll(await atButton.evaluate(element => element.getBoundingClientRect().top + scrollY - 1))
  await merge.focus()
  await wait(1100)
  assert.equal(await merge.isDisabled(), false)
  assert.ok(await merge.evaluate(element => element === document.activeElement && !element.hasAttribute('aria-describedby')), 'it keeps the focus, and needs no reason any more')
  assert.deepEqual(await merge.evaluate(element => ['first', 'second'].map(words => {
    const said = document.querySelector('#said')
    said.textContent = words
    element.click()
    return said.textContent
  })), ['', 'second'], 'one press at a time')
  assert.ok(await merge.evaluate(element => element === document.activeElement), 'nor does its work take the focus')
  // A phone with the largest text, the longest title that GitHub allows, and every sensitive part that there is.
  const parts = Array.from({length: 19}, (_, i) => `the part number ${i + 1}, which has a rather long name`)
  await seen.tab.setViewportSize({width: 360, height: 640})
  // The names of the parts, if they fit, and else how many there are.
  const NAMED = /it changes the part number 1, [^]*; the part number 2, /
  const workflows = Array.from({length: 6}, (_, i) => `.github/workflows/a-rather-long-name-${i}.yml`)
  for (const [title, some, size, said, run = []] of [['Word '.repeat(51), parts.slice(0, 2), '34px', NAMED], ['W'.repeat(256), parts, '34px', /it changes 19 sensitive parts/], ['Few words', parts.slice(0, 8), '17px', NAMED],
    [`Few words${'\u00a0'.repeat(200)}and more`, [], '17px', /^#7: Few words and more\n/], [`Few words${'\u2800\u3164'.repeat(100)}and more`, [], '17px', /^#7: Few words and more\n/],
    ['W'.repeat(256), parts, '34px', /Careful: this changes what GitHub runs, which can get at the secrets for deploying\. See the top\./, workflows]]) {
    world.change = {...CHANGE, title, parts: some, workflows: run}
    await seen.tab.reload()
    await seen.tab.evaluate(given => { document.documentElement.style.fontSize = given }, size)
    await seen.tab.evaluate(() => dispatchEvent(new Event('resize')))
    await merge.waitFor()
    assert.match(await atButton.innerText(), said)
  }
  await shoot(seen, 'large')
  world.change = CHANGE
  step('the button waits until what it merges has been in view for a second, in the window that’s used')

  // Code in achat's page, such as an extension of a room, has no way to this page's passkey, wherever it asks from.
  const evil = await openPhone()
  await evil.tab.goto(achat)
  const attempts = await evil.tab.evaluate(async page => {
    const {hostname} = new URL(page)
    /** Null if the window was asked too early: it has lost its connection to the browser then, for good. */
    const askIn = async (place, rpId) => {
      const {name, message = ''} = await place.navigator.credentials.get({publicKey: {challenge: new Uint8Array(32), rpId, timeout: 1000}}).then(() => ({name: 'worked'}), error => error)
      if (message.includes('not enabled in this document')) return 'forbidden'
      if (name !== 'NotSupportedError') return name
      // Chromium's other reason for that name is that this test's finger isn't in that window. The address was fine
      // then, so it must never pass for a refusal.
      return message.includes('Error connecting') ? null : 'allowed'
    }
    const ask = async (open, rpId) => {
      for (;;) {
        const answer = await askIn(await open(), rpId)
        if (answer) return answer
      }
    }
    const frame = src => new Promise(resolve => {
      const element = Object.assign(document.createElement('iframe'), {onload: () => resolve(element.contentWindow), ...(src && {src})})
      document.body.append(element)
    })
    const places = {page: async () => window, 'empty frame': () => frame(), 'empty window': async () => open('about:blank'), 'frame of the page': () => frame(page + 7), 'window of the page': async () => {
      const opened = open(page + 7)
      // Out of reach once it has loaded, which looks as if it were closed.
      while (!opened.closed) await new Promise(resolve => setTimeout(resolve, 20))
      return opened
    }, 'window with a page of its own': async () => {
      const opened = open(URL.createObjectURL(new Blob(['<p>'], {type: 'text/html'})))
      while (opened.location.href === 'about:blank') await new Promise(resolve => setTimeout(resolve, 20))
      return opened
    }}
    const results = {}
    for (const [name, place] of Object.entries(places)) results[name] = await ask(place, hostname).catch(error => error.name)
    const own = await ask(places['empty window'], location.hostname) // to see that asking from there can work at all
    results['to the server'] = await fetch(`${page}open`, {method: 'POST', body: '{"pull":7}'}).then(() => 'worked', error => error.name)
    return {...results, 'for a passkey of achat’s': own}
  }, page)
  assert.deepEqual(attempts, {page: 'forbidden', 'empty frame': 'forbidden', 'empty window': 'SecurityError', 'frame of the page': 'SecurityError', 'window of the page': 'SecurityError', 'window with a page of its own': 'SecurityError', 'to the server': 'TypeError', 'for a passkey of achat’s': 'allowed'})
  problems.length = 0 // the browser says so, too
  step('code in achat can’t ask for the passkey, from no window or frame that it can make')

  world.change = {...CHANGE, review: 'there is 1 finding that nobody has looked into'}
  await phone.tab.goto(`${page}7`)
  await phone.reads('Note that there is 1 finding that nobody has looked into.')
  step('it says what a review has found that nobody has dealt with')

  world.change = {...CHANGE, problem: 'It changes something in .github/ other than a workflow. That needs the owner’s computer.'}
  await phone.tab.goto(`${page}7`)
  await phone.reads('That needs the owner’s computer')
  assert.equal(await phone.tab.getByRole('main').getByRole('button').count(), 0)
  step('there’s no button for what it can’t merge')

  const WORKFLOWS = ['.github/workflows/check.yml', '.github/workflows/deploy.yml']
  world.change = {...CHANGE, workflows: WORKFLOWS, parts: ['how checks and deploys run', ...CHANGE.parts]}
  await phone.tab.goto(`${page}7`)
  const [careful, box] = [phone.tab.locator('section', {has: phone.tab.getByRole('heading', {name: 'Careful: this changes what GitHub runs'})}), phone.tab.locator('.act')]
  assert.match(await careful.innerText(), /check\.yml\n+\.github\/workflows\/deploy\.yml\n+Such a file can get at the secrets that achat is deployed with\. It also decides what is checked[^]*leave it for the computer\./)
  assert.match(await box.innerText(), /Careful: this changes what GitHub runs \(\.github\/workflows\/check\.yml, \.github\/workflows\/deploy\.yml\)\. Such a file can get at the secrets that achat is deployed with\. Look closely: it changes how checks and deploys run; the server part/)
  await shoot(phone, 'workflow')
  world.change = {...world.change, workflows: Array.from({length: 120}, (_, i) => `.github/workflows/a-rather-long-name-${i}.yml`)}
  await phone.tab.goto(`${page}7`)
  await box.getByText('Careful: this changes what GitHub runs (120 files, listed at the top). Such a file can get at the secrets that achat is deployed with. Look closely: it changes 2 sensitive parts, listed at the top.', {exact: true}).waitFor()
  assert.match(await careful.innerText(), /name-0\.yml[^]*name-119\.yml/)
  // What an older version noted says nothing of workflows.
  world.change = CHANGE
  await phone.tab.goto(`${page}7`)
  await box.waitFor()
  assert.equal(await careful.count(), 0)
  step('at the button it says that a change is to what GitHub runs, which files, and what they can get at')

  Object.assign(world, {change: {...CHANGE, isRunning: true}, state: 'open'})
  const merged = world.merged.length
  await phone.tab.reload()
  await phone.reads('Its checks are still running.')
  await shoot(phone, 'running')
  // They pass while it's open for long. There's nothing new to read.
  world.change = CHANGE
  world.late += 6 * 60_000
  await phone.tab.clock.fastForward(6 * 60_000)
  await phone.tab.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await phone.tab.getByRole('button', {name: 'Merge #7', exact: true}).waitFor()
  assert.equal(await phone.tab.locator('#said').textContent(), '')
  world.change = {...CHANGE, isRunning: true}
  await mac.tab.goto(`${page}7`) // the phone has been removed above
  await mac.press('Merge #7 once they pass')
  await mac.reads('You approved this. It merges once its checks have passed')
  await mac.reads('Approved.')
  await shoot(mac, 'approved')
  assert.deepEqual([await mac.tab.getByRole('main').getByRole('button').count(), world.merged.length], [0, merged])
  step('while the checks run, it can be approved once, and the page says that it isn’t merged yet')
  assert.deepEqual(problems, [])
}

const isOver = setTimeout(() => {
  console.log('merge-test: FAIL (it took over 90s)')
  process.exit(1)
}, 90_000)
const passed = await run().then(() => true, async error => {
  console.error(error, problems)
  for (const context of browser.contexts()) for (const tab of context.pages()) console.error(await tab.locator('body').innerText().catch(() => ''))
  return false
})
clearTimeout(isOver)
await browser.close()
await vite.close()
server.close()
console.log(passed ? 'merge-test: PASS' : 'merge-test: FAIL')
process.exit(passed ? 0 : 1)
