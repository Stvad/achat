// An extension of 6 MB with more than half a million lines, which goes as a file: from a message to turning it on, a new version, compared with the one before, and without a connection.
// What a browser does with that much is what only a browser can show. The rest is in engine-tests/longExtensions.test.ts.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {hold, openRoom, press, until, untilNextPress, uploadEncrypted} from './fixture.mjs'
import * as texts from '../../src/features/extensions/texts.ts'

/** In bytes. `LARGE=48000000` tries one that's nearly as large as achat and the test server take. */
const LARGE = Number(process.env.LARGE ?? 6_000_000)

/** Mostly short, so that there are more than half a million: as many rows to draw as 20 MB of usual code has, and more than one box holds (`MOST_IN_BOX` in code.ts). */
const line = i => (i % 9 ? `// ${i}${i % 50 ? '' : `: a little sugar, and ${'more of it, '.repeat(i % 7)}then into the oven`}` : '')
const cake = (words, size) => {
  const start = `/**
 * @name Birthday cake
 * @description Shows a small cake below every message.
 */
globalThis.baked = '${words}'
export default ({messageExtrasFacet, React: {createElement: h}}) => {
`
  const end = `
  return messageExtrasFacet.of({id: 'birthday-cake/cake', place: 'below', Component: () => h('small', null, '${words}')})
}
`
  const lines = []
  for (let [i, length] = [0, start.length + end.length]; length < size; i++) length += lines.push(line(i)) && line(i).length + 1
  return start + lines.join('\n') + end
}

export const run = async ({page, context, app, gate, bob, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  const mine = page.getByRole('region', {name: texts.addAnExtension, exact: true}).or(page.getByRole('region', {name: texts.update, exact: true}))
  const timed = async act => {
    const began = performance.now()
    await act()
    return `${Math.round(performance.now() - began)} ms`
  }
  const write = async code => bob.sendEvent(roomId, 'm.room.message', {
    msgtype: 'm.file', body: texts.forAchat('Birthday cake'), filename: 'Birthday cake.js', info: {mimetype: 'text/javascript', size: Buffer.byteLength(code)}, file: await uploadEncrypted(bob, Buffer.from(code)),
    'dev.achat.extension.file': {hash: createHash('sha256').update(code).digest('hex'), name: 'Birthday cake'},
  })
  /** What it does, and not the same words in its code. */
  const cakes = words => page.locator('small').getByText(words, {exact: true}).first()
  /** Long code stands in several boxes. */
  const shownCode = () => mine.locator('figure:has(> pre)').last().evaluate(figure => [...figure.querySelectorAll('pre')].map(({textContent}) => textContent).join(''))

  /** Which of them has run on this page. Its code says so before it does anything else. */
  const ran = () => page.evaluate(() => globalThis.baked ?? null)
  /** From the link under its message on. */
  const take = async (code, words, name, {lookAs, there, turnOnAs, before = async () => {}, open = async () => {}, shown = async () => {}}) => {
    await write(code)
    await page.goto(`${app}/#/room/${encodeURIComponent(roomId)}`)
    const look = page.getByRole('link', {name: lookAs}).last()
    await look.waitFor()
    const ranBefore = await ran()
    await look.scrollIntoViewIfNeeded()
    await look.click()
    const download = mine.getByRole('button', {name: texts.download})
    await before(download)
    const took = await timed(async () => {
      await press(download)
      await there.waitFor()
    })
    await open()
    assert.ok(await shownCode() === code, 'all of the new code is shown')
    await shown()
    await shot(name)
    await mine.locator('pre').last().scrollIntoViewIfNeeded()
    await page.evaluate(() => new Promise(drawn => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(drawn))))) // what comes into sight is drawn a frame later
    await shot(`${name}-code`)
    await press(mine.getByRole('button', {name: texts.skipToEnd}))
    const pressedAt = Date.now()
    const button = mine.getByRole('button', {name: turnOnAs, exact: true})
    await until('the button to be in sight', () => button.evaluate(element => element.getBoundingClientRect().bottom <= innerHeight))
    await shot(`${name}-end`)
    assert.equal(await ran(), ranBefore, 'nothing of it runs before somebody says so')
    await untilNextPress(pressedAt)
    await press(button)
    await until('it to run', async () => await ran() === words)
    await page.goto(`${app}/#/room/${encodeURIComponent(roomId)}`)
    await cakes(words).waitFor()
    return took
  }
  await openRoom(page, /Secret plans/)
  const first = cake('🍰 a slice', LARGE)
  const opened = await take(first, '🍰 a slice', 'first', {shown: async () => assert.ok(await mine.locator('pre').count() > 1, 'it takes more than one box'), lookAs: texts.takeALook, there: mine.getByRole('button', {name: texts.showCode}), open: () => press(mine.getByRole('button', {name: texts.showCode})), turnOnAs: texts.add, before: async download => {
    const letThrough = hold(gate, 'downloadsHeld')
    await press(download)
    const cancel = mine.getByRole('button', {name: texts.cancel})
    await cancel.waitFor()
    await cancel.scrollIntoViewIfNeeded()
    await shot('getting')
    await cancel.click()
    await mine.getByText(texts.cancelled).waitFor()
    letThrough()
    await press(mine.getByRole('button', {name: texts.tryAgain}))
  }})
  step(`${LARGE / 1e6} MB from a message: called off, then shown after ${opened}, and it runs once it’s turned on`)

  const second = first.replaceAll('🍰 a slice', '🧁 a cupcake').replace('// 10\n', '// Another 10\n')
  // By few elements: for the text of all, Playwright would copy the code, and with 50 MB it runs out of memory.
  const onlyChanged = mine.getByRole('button', {name: texts.onlyWhatChanged})
  const compared = await take(second, '🧁 a cupcake', 'compared', {lookAs: texts.seeWhatChanged, there: onlyChanged.or(mine.locator('.to-read > p', {hasText: texts.tooDifferentSoAll})), turnOnAs: texts.update, shown: async () => {
    if (first.length + second.length > 50_000_000) return // `MOST_TO_COMPARE`
    await press(onlyChanged)
    await mine.locator('ins').first().waitFor()
    assert.equal(await mine.locator('ins').count(), 3, 'only the lines that changed are new')
    await press(mine.getByRole('button', {name: texts.showAllCode}))
    await mine.locator('pre').last().waitFor()
  }})
  step(`a new version, compared with that: shown after ${compared}, and it runs in its place`)

  await context.setOffline(true)
  const started = await timed(async () => {
    await page.reload()
    await cakes('🧁 a cupcake').waitFor()
  })
  await context.setOffline(false)
  step(`it works without a connection, ${started} after achat was opened`)
}
