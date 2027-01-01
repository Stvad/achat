// Extensions of 300 KB and of 20 MB, which go as files: from a message to turning one on, new versions, compared with the one before, and without a
// connection. What a browser does with that much is what only a browser can show. The rest is in engine-tests/longExtensions.test.ts.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {hold, openRoom, until, uploadEncrypted} from './fixture.mjs'

/** In bytes. `LARGE=48000000` tries one that's nearly as large as achat and the test server take. */
const LARGE = Number(process.env.LARGE ?? 20_000_000)

const line = i => (i % 9 ? `  // Flavour ${i}: a little sugar, and ${'more of it, '.repeat(i % 5)}then into the oven.` : '')
const cake = (words, size) => {
  const start = `/**
 * @name Birthday cake
 * @description Shows a small cake below every message.
 */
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
  const mine = page.getByRole('region', {name: 'Your extensions'})
  const settled = () => until('nothing to have just appeared', async () => await page.locator('[data-settling]').count() === 0)
  const timed = async act => {
    const began = performance.now()
    await act()
    return `${Math.round(performance.now() - began)} ms`
  }
  const write = async code => bob.sendEvent(roomId, 'm.room.message', {
    msgtype: 'm.file', body: 'An extension for achat: “Birthday cake”', filename: 'Birthday cake.js', info: {mimetype: 'text/javascript', size: Buffer.byteLength(code)}, file: await uploadEncrypted(bob, Buffer.from(code)),
    'dev.achat.extension.file': {hash: createHash('sha256').update(code).digest('hex'), name: 'Birthday cake'},
  })
  /** What it does, and not the same words in its code. */
  const cakes = words => page.locator('small').getByText(words, {exact: true}).first()
  /** Long code stands in several boxes. */
  const shownCode = () => mine.locator('figure:has(> pre)').last().evaluate(figure => [...figure.querySelectorAll('pre')].map(({textContent}) => textContent).join(''))

  const first = cake('🎂 a cake', 300_000)
  await write(first)
  await openRoom(page, /Secret plans/)
  const look = page.getByRole('button', {name: 'Look at this extension'})
  await look.scrollIntoViewIfNeeded()
  await shot('message')
  const opened = await timed(async () => {
    await look.click()
    await mine.getByRole('button', {name: 'To the end'}).waitFor()
  })
  assert.ok(await shownCode() === first, 'all of the code is shown')
  await shot('page')
  await settled()
  await mine.getByRole('button', {name: 'To the end'}).click()
  await mine.getByRole('button', {name: 'Turn on'}).waitFor()
  await until('the button to be in sight', () => mine.getByRole('button', {name: 'Turn on'}).evaluate(element => element.getBoundingClientRect().bottom <= innerHeight))
  await shot('end')
  await settled()
  await mine.getByRole('button', {name: 'Turn on'}).click()
  await mine.getByRole('status').getByText('On.', {exact: true}).waitFor()
  step(`300 KB from a message: shown after ${opened}, and on`)

  /** A new version, from the button under its message on. */
  const take = async (code, words, name, {before = async () => {}, shown = async () => {}}) => {
    await write(code)
    await page.goto(`${app}/#/room/${encodeURIComponent(roomId)}`)
    await page.locator('.message').nth(1).waitFor()
    const update = page.getByRole('button', {name: /^Update “Birthday cake”/}).last()
    await update.scrollIntoViewIfNeeded()
    await before(update)
    const took = await timed(async () => {
      await update.click()
      await mine.getByRole('button', {name: 'To the end'}).waitFor()
    })
    assert.ok(await shownCode() === code, 'all of the new code is shown')
    await shown()
    await shot(name)
    await mine.locator('pre').last().scrollIntoViewIfNeeded()
    await page.evaluate(() => new Promise(drawn => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(drawn))))) // what comes into sight is drawn a frame later
    await shot(`${name}-code`)
    await settled()
    await mine.getByRole('button', {name: 'To the end'}).click()
    const button = mine.getByRole('button', {name: 'Update', exact: true})
    await until('the button to be in sight', () => button.evaluate(element => element.getBoundingClientRect().bottom <= innerHeight))
    await shot(`${name}-end`)
    await button.click()
    await cakes(words).waitFor()
    return took
  }
  const second = cake('🍰 a slice', LARGE)
  step(`a new version of ${LARGE / 1e6} MB: shown after ${await take(second, '🍰 a slice', 'larger', {before: async update => {
    const letThrough = hold(gate, 'downloadsHeld')
    await update.click()
    const cancel = page.getByRole('button', {name: 'Cancel'})
    await cancel.waitFor()
    await cancel.scrollIntoViewIfNeeded()
    await shot('getting')
    await cancel.click()
    await page.getByText('You called that off.').waitFor()
    letThrough()
  }})}, and on`)
  const third = second.replace('🍰 a slice', '🧁 a cupcake').replace('// Flavour 10:', '// Another flavour, 10:')
  const compared = await take(third, '🧁 a cupcake', 'compared', {shown: async () => {
    if (second.length + third.length > 50_000_000) { // `MOST_TO_COMPARE`
      // Not by its text: Playwright would copy all of the page's for that, and run out of memory.
      return until('it to say so', () => page.evaluate(() => [...document.querySelectorAll('.extensions p')].some(one => one.textContent.startsWith('Too much is different'))))
    }
    await mine.locator('ins').first().waitFor()
    assert.equal(await mine.locator('ins').count(), 2, 'only the lines that changed are new')
  }})
  step(`the next one, compared with that: shown after ${compared}, and on`)

  await context.setOffline(true)
  const started = await timed(async () => {
    await page.reload()
    await cakes('🧁 a cupcake').waitFor()
  })
  await context.setOffline(false)
  step(`it works without a connection, ${started} after achat was opened`)
}
