#!/usr/bin/env node
// How achat does with a large account, on a slow processor and a slow connection. Not part of the checks.
//   pnpm build && pnpm measure [chromium|webkit]... [--rooms 300] [--messages 5000] [--cpu 4] [--only busy,back,hour,all]
// Measures what's in dist/. The first time it makes the account and signs both browsers in, which takes about ten
// minutes. That's kept in .local/, so afterwards a run takes about two. `all`, which loads the whole long chat, takes
// minutes more and runs only when named. Compare only numbers from the same computer.
import {cpSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {parseArgs} from 'node:util'
import {execFileSync} from 'node:child_process'
import * as playwright from 'playwright'
import {PASSWORD, serveApp} from '../browser/fixture.mjs'
import {startHomeserver} from '../homeserver.mjs'
import {largeAccount, send} from './account.mjs'
import {installMeters} from './meters.mjs'
import {slowNetwork, slowProcessor} from './slow.mjs'

const {values, positionals} = parseArgs({allowPositionals: true, options: {
  rooms: {type: 'string', default: '300'}, messages: {type: 'string', default: '5000'}, cpu: {type: 'string', default: '4'}, only: {type: 'string'},
}})
const browserNames = positionals.length ? positionals : ['chromium', 'webkit']
const wanted = values.only?.split(',')
const PARTS = ['busy', 'hour', 'back', 'all', 'none']
if (wanted?.some(part => !PARTS.includes(part))) throw new Error(`--only takes some of ${PARTS.join(', ')}.`)

for (const method of ['log', 'debug', 'info', 'warn', 'trace']) {
  const original = console[method]
  console[method] = (...args) => typeof args[0] === 'string' && /^(measure:|\|)/.test(args[0]) && original(...args)
}
const started = performance.now()
const log = text => console.log(`measure: ${((performance.now() - started) / 1000).toFixed(0)}s ${text}`)

/** Always the same, because the browser keeps what it has stored by address, and the session has the server's. */
const PORTS = {chromium: [19_000, 19_001], webkit: [19_010, 19_011]}
const STARTS = 3
const engineId = JSON.parse(readFileSync('engine/lock.json', 'utf8'))
const ENGINE = String(Object.values(engineId).find(value => typeof value === 'string')).replace(/[^\w]/g, '').slice(0, 12)

/** A server and a browser that begin with what's in `folder`. */
const openWorld = async (browserName, {server, profile: kept}) => {
  const [appPort, serverPort] = PORTS[browserName]
  const homeserver = await startHomeserver({}, {from: server})
  const network = await slowNetwork(serverPort, homeserver.url)
  const files = await serveApp(network.url)
  const appNetwork = await slowNetwork(appPort, files.url)
  const profile = mkdtempSync(join(tmpdir(), 'achat-measure-'))
  process.once('exit', () => rmSync(profile, {recursive: true, force: true})) // some 100 MB, also after a failure
  if (kept) cpSync(kept, profile, {recursive: true})
  let context
  const launch = async () => {
    context = await playwright[browserName].launchPersistentContext(profile, {viewport: {width: 390, height: 844}, deviceScaleFactor: 2, hasTouch: true, isMobile: true})
    context.setDefaultTimeout(240_000)
    await context.addInitScript(installMeters)
    return context.pages()[0] ?? context.newPage()
  }
  return {
    homeserver, profile, launch, app: appNetwork.url, server: network.url,
    network: {set slow(on) { network.slow = appNetwork.slow = on }, get received() { return network.received }},
    closeBrowser: () => context.close(),
    stop: async () => {
      await context?.close()
      for (const each of [network, appNetwork, files, homeserver]) each.stop()
      rmSync(profile, {recursive: true, force: true})
    },
  }
}

const roomsShown = (page, count) => page.waitForFunction(least => document.querySelectorAll('.rooms > li').length >= least, count)

/** The engine reads old messages slowly, so that nobody notices. Here somebody waits for it. */
const hurrySearch = page => page.evaluate(() => window.meters.ask('session.set_search_options', {
  sharing: false, disk_budget_mb: 512, crawler: true, unmetered_only: false, server_search: true,
  tuning: {crawl_pause_ms: 1, trickle_pause_ms: 1, flush_interval_secs: 5, batch: 100, base_events: 100_000, max_events: 100_000},
}))

/** Signs in and waits until the search has read everything, which achat does once on each device. */
const signedIn = async (browserName, account) => {
  const folder = `${account.folder}-${browserName}-${ENGINE}`
  const about = {server: join(folder, 'server'), profile: join(folder, 'profile')}
  if (existsSync(folder)) return about
  const world = await openWorld(browserName, {server: account.folder})
  const own = mkdtempSync(`${folder}-`)
  try {
    const page = await world.launch()
    await page.goto(world.app)
    await page.getByLabel('Server', {exact: true}).fill(world.server)
    await page.getByRole('button', {name: 'Continue'}).click()
    await page.getByLabel('Username').fill(account.user)
    await page.getByLabel('Password').fill(PASSWORD)
    await page.getByRole('button', {name: 'Sign in'}).click()
    await page.getByRole('button', {name: 'Enter recovery key'}).click()
    await page.getByLabel('Recovery key or passphrase').fill(account.recoveryKey)
    await page.getByRole('button', {name: 'Unlock'}).click()
    await page.getByRole('button', {name: 'Enter recovery key'}).or(page.getByLabel('Recovery key or passphrase')).waitFor({state: 'detached'})
    await roomsShown(page, account.rooms)
    log(`${browserName} is signed in, and reads all messages for the search`)
    await hurrySearch(page)
    await page.getByLabel('Search', {exact: true}).fill('canoe')
    await page.locator('.found:not([aria-busy=true])').waitFor()
    await page.waitForFunction(() => !document.querySelector('.reach')?.textContent.includes('still being read'), null, {timeout: 30 * 60_000, polling: 1000})
    log(`${browserName} has read them: ${await page.locator('.reach').innerText({timeout: 100}).catch(() => 'all')}`)
    await world.closeBrowser()
    world.homeserver.save(join(own, 'server'))
    cpSync(world.profile, join(own, 'profile'), {recursive: true})
    renameSync(own, folder)
  } finally {
    rmSync(own, {recursive: true, force: true})
    await world.stop()
  }
  return about
}

/** What the page's process uses, in MB, with our engine in it. */
const memoryOf = marker => {
  const rows = execFileSync('ps', ['-axww', '-o', 'pid=,ppid=,rss=,args='], {encoding: 'utf8', maxBuffer: 1e8}).split('\n').map(row => /^ *(\d+) +(\d+) +(\d+) (.*)$/.exec(row)).filter(Boolean)
  const found = new Set(rows.filter(([,,,, args]) => args.includes(marker)).map(([, pid]) => pid))
  for (let before = -1; before !== found.size;) {
    before = found.size
    for (const [, pid, parent] of rows) if (found.has(parent)) found.add(pid)
  }
  const page = rows.filter(([, pid,,, args]) => found.has(pid) && /--type=renderer|WebProcess|WebContent/.test(args))
  if (page.length === 0) throw new Error('Found no process of the page, so its memory can’t be measured here.')
  return Math.round(Math.max(...page.map(([,,, kb]) => Number(kb))) / 1024)
}

const middle = list => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)]
const slowest = (list, part = 0.95) => list.toSorted((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * part))]
const ms = value => (value >= 1000 ? `${(value / 1000).toFixed(1)} s` : `${Math.round(value)} ms`)

const measure = async (browserName, account) => {
  const rows = new Map()
  const note = (what, value) => {
    rows.set(what, value)
    log(`${browserName}: ${what}: ${value}`)
  }
  const world = await openWorld(browserName, await signedIn(browserName, account))
  let normalSpeed = async () => {}
  const slowDown = () => {
    world.network.slow = true
    normalSpeed = slowProcessor(world.profile, Number(values.cpu))
  }
  const speedUp = async () => {
    world.network.slow = false
    await normalSpeed()
    normalSpeed = async () => {}
  }
  const {longRoom, busyRoom, crowd, ids} = account
  const go = (page, hash) => page.evaluate(to => { location.hash = to }, hash)
  const link = (roomId, ...more) => `#/room/${[roomId, ...more].map(encodeURIComponent).join('/')}`
  const typing = async (page, keys = 15) => {
    const box = page.getByRole('textbox', {name: 'Message', exact: true})
    await box.focus()
    await page.evaluate(() => { window.meters.keys.length = 0 })
    for (let i = 0; i < keys; i++) {
      await page.keyboard.press('a')
      await page.waitForTimeout(100)
    }
    await page.waitForFunction(count => window.meters.keys.length >= count, keys)
    const times = await page.evaluate(() => window.meters.keys)
    await box.fill('')
    return `${ms(middle(times))}, at worst ${ms(Math.max(...times))}`
  }
  const scrolling = async page => {
    const {frames, moved} = await page.evaluate(() => window.meters.scroll(2500))
    return `${ms(middle(frames))} a frame, 95% within ${ms(slowest(frames))}, at worst ${ms(Math.max(...frames))} (${Math.round(moved)} px)`
  }
  const isWanted = what => !wanted || wanted.includes(what)

  try {
    // Once at full speed, so that the browser has this version of the app, as after the first start.
    const first = await world.launch()
    await first.goto(world.app)
    await roomsShown(first, account.rooms)
    const wantedApp = /\/assets\/index-[^"]+\.js/.exec(readFileSync('dist/index.html', 'utf8'))[0]
    const runs = page => page.evaluate(() => document.querySelector('script[type=module]').getAttribute('src'))
    for (let tries = 0; await runs(first) !== wantedApp; tries++) {
      if (tries === 20) throw new Error('achat doesn’t change to the version in dist/.')
      await first.waitForTimeout(500)
      await first.reload()
      await roomsShown(first, account.rooms)
    }
    const speed = await first.evaluate(() => window.meters.work())

    const open = async (page, roomId) => {
      await page.evaluate(href => { window.meters.click(href) }, link(roomId))
      await page.waitForFunction(() => window.meters.marks.messages)
      return ms(await page.evaluate(() => window.meters.marks.messages - window.meters.marks.clicked))
    }
    // More than once, because what the engine does meanwhile isn't always the same.
    const starts = []
    let [page, before] = [first, 0]
    while (starts.length < STARTS) {
      await speedUp()
      await world.closeBrowser()
      page = await world.launch()
      await page.goto(`${world.app}/push/key`)
      slowDown()
      await page.waitForTimeout(1500)
      const factor = await page.evaluate(() => window.meters.work()) / speed
      if (factor < values.cpu / 2 || factor > values.cpu * 2) throw new Error(`The processor is ${factor.toFixed(1)} times slower, not ${values.cpu}. Were all of the browser’s processes found, and only those?`)
      before = world.network.received
      await page.goto(world.app, {waitUntil: 'commit'})
      await page.waitForFunction(() => window.meters.marks.rooms)
      if (await runs(page) !== wantedApp) throw new Error('This isn’t the version in dist/.')
      const rooms = ms(await page.evaluate(() => window.meters.marks.rooms))
      await roomsShown(page, account.rooms)
      const all = ms(await page.evaluate(() => performance.now()))
      const memory = `${memoryOf(world.profile)} MB`
      starts.push({'Processor, times slower': factor.toFixed(1), 'Opening achat: first rooms': rooms, 'Opening achat: all rooms': all, 'Memory with the room list': memory, 'Opening the long chat right after': await open(page, longRoom)})
    }
    for (const what of Object.keys(starts[0])) note(what, starts.map(start => start[what]).join(', '))
    note('A key press there, just opened', await typing(page))
    note('Received until then', `${Math.round((world.network.received - before) / 1024)} kB`)
    note('Scrolling up there', await scrolling(page))

    if (isWanted('busy')) {
      note('Opening the busy group', await open(page, busyRoom))
      const talk = (async () => {
        for (let i = 0; i < 25; i++) {
          void send(world.homeserver.url, crowd[i % crowd.length], busyRoom, {msgtype: 'm.text', body: `and ${i} more`}).catch(() => {})
          await page.waitForTimeout(200)
        }
      })()
      talk.catch(() => {}) // when the browser is closed because of another error, that one counts
      note('A key press there, with 5 new messages a second', await typing(page, 25))
      await talk
    }

    if (isWanted('hour')) {
      await speedUp()
      await go(page, '#/')
      await page.waitForTimeout(1000)
      const before = memoryOf(world.profile)
      for (let minute = 0; minute < 60; minute++) {
        void send(world.homeserver.url, crowd[minute % crowd.length], busyRoom, {msgtype: 'm.text', body: `minute ${minute}`}).catch(() => {})
        await page.evaluate(n => { window.meters.click(document.querySelectorAll('.rooms a')[n].getAttribute('href')) }, minute)
        await page.waitForFunction(() => window.meters.marks.messages)
        await page.evaluate(() => window.meters.scroll(200))
        await go(page, '#/')
        await page.locator('.rooms a').first().waitFor()
      }
      note('Memory before and after opening 60 chats', `${before} MB, ${memoryOf(world.profile)} MB`)
      slowDown()
    }

    /** On a slow device, the chat would still be there when it's opened again. */
    const leave = async page => {
      await go(page, '#/')
      await page.locator('.conversation').waitFor({state: 'detached'})
    }
    const back = async (n, what) => {
      const target = ids[ids.length - n]
      const from = await page.evaluate(() => performance.now())
      await go(page, link(longRoom, 'message', target))
      await page.waitForFunction(id => document.querySelector(`[data-event="${id}"]`), target, {polling: 100})
      note(what, ms(await page.evaluate(() => performance.now()) - from))
    }
    const withLoaded = async messages => {
      slowDown()
      await page.waitForTimeout(1000)
      note(`A key press with ${messages} loaded`, await typing(page))
      note(`Scrolling with ${messages} loaded`, await scrolling(page))
      note(`Drawn then`, `${await page.evaluate(() => document.querySelectorAll('.message').length)} messages, ${await page.evaluate(() => document.querySelectorAll('*').length)} elements, ${memoryOf(world.profile)} MB`)
      await go(page, '#/')
      await page.waitForTimeout(500)
      note(`Opening the chat again with ${messages} loaded`, await open(page, longRoom))
    }
    if (isWanted('back') && ids.length > 1000) {
      for (const [n, what] of [[200, 'Going back 200 messages'], [1000, 'Going back 1,000 messages']]) {
        await leave(page)
        await open(page, longRoom)
        await back(n, what)
      }
      await speedUp()
      await leave(page)
      await open(page, longRoom)
      await page.evaluate(id => window.meters.toMessage(id), ids[ids.length - 1000])
      await withLoaded('1,000')
    }

    if (wanted?.includes('all')) {
      await speedUp()
      await go(page, '#/')
      await open(page, longRoom)
      await page.evaluate(() => window.meters.toStart())
      await withLoaded('all')
    }
    await speedUp()
  } finally {
    await normalSpeed()
    await world.stop()
  }
  return rows
}

const account = await largeAccount({rooms: Number(values.rooms), messages: Number(values.messages)}, what => log(`the account has its ${what}`))
// Side by side: slowed down, neither uses all of a processor.
const ended = await Promise.allSettled(browserNames.map(browserName => measure(browserName, account)))
for (const {reason} of ended) if (reason) throw reason
const results = ended.map(({value}) => value)
const table = [['', ...browserNames], ['---', ...browserNames.map(() => '---')], ...[...results[0].keys()].map(what => [what, ...results.map(rows => rows.get(what) ?? '')])]
console.log(table.map(cells => `| ${cells.join(' | ')} |`).join('\n'))
process.exit(0)
