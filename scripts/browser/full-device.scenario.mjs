// A device with room for one engine, not two. The next one has to take the place of the one before. Only Chromium lets a test say how
// much room there is.
import assert from 'node:assert/strict'
import {readdirSync, readFileSync} from 'node:fs'
import {until} from './fixture.mjs'

const files = readdirSync('dist/assets')
const [entry, engine] = [/^index-.+\.js$/, /^sable_wasm_bg-.+\.wasm$/].map(name => files.find(file => name.test(file)))
/** As a release with another engine has it: whatever names the engine changes, and so does its own name. */
const renamed = new Map([[engine, engine.replace(/-[\w-]+\./, '-nextnext.')]])
const inNext = text => [...renamed].reduce((all, [name, next]) => all.replaceAll(name, next), text)
for (const scripts = files.filter(file => file.endsWith('.js')).map(file => [file, readFileSync(`dist/assets/${file}`, 'utf8')]);;) {
  const [file] = scripts.find(([file, text]) => !renamed.has(file) && [...renamed.keys()].some(name => text.includes(name))) ?? []
  if (!file) break
  renamed.set(file, file.replace(/-[\w-]+\.js$/, '-nextnext.js'))
}
/** `until` is how long the version before may go on. */
const nextPage = until => inNext(readFileSync('dist/index.html', 'utf8'))
  .replace(/<meta name="engine" content="(\w+)">\s*<meta name="older-engines" content="/, `<meta name="engine" content="next"><meta name="older-engines" content="$1=${until} `)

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

  for (const [name, next] of renamed) {
    const file = readFileSync(`dist/assets/${name}`)
    const [type, body] = name === engine ? ['application/wasm', file] : ['text/javascript', inNext(file.toString())]
    answers.set(`/assets/${next}`, response => response.writeHead(200, {'content-type': type}).end(body))
  }
  answers.set('/', nextPage('2099-01-01'))
  assert.equal(await open(), entry)
  await until('it to be noted that there’s no room', () => page.evaluate(async () => !!await (await caches.open('achat-shell-v1')).match('/no-room')))
  assert.deepEqual(await kept(), {version: entry, engines: [engine]})
  step('the version before goes on for as long as it may')

  answers.set('/', nextPage('2000-01-01'))
  assert.equal(await open(), renamed.get(entry))
  await until('the new version to be kept', async () => (await kept()).version === renamed.get(entry))
  assert.deepEqual((await kept()).engines, [renamed.get(engine)])
  await context.setOffline(true)
  assert.equal(await open(), renamed.get(entry))
  await context.setOffline(false)
  step('after that the new engine takes its place, and opens without a connection')
}
