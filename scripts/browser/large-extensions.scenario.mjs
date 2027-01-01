// Extensions of 300 KB and of 2 MB, which go as files: from a message to turning one on, a new version, one's own without a connection, sending it on, and putting it
// into a conversation. What a browser does with that much is what only a browser can show. The rest is in engine-tests/longExtensions.test.ts.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {openRoom, until, uploadEncrypted} from './fixture.mjs'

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

export const run = async ({page, context, app, bob, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  const mine = page.getByRole('region', {name: 'Your extensions'})
  const settled = () => page.locator('[data-settling]').waitFor({state: 'detached'})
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
  const shownCode = () => mine.locator('pre').last().evaluate(element => element.textContent)

  const first = cake('🎂 a cake', 300_000)
  await write(first)
  await openRoom(page, /Secret plans/)
  const look = page.getByRole('button', {name: 'Look at this extension'})
  await look.scrollIntoViewIfNeeded()
  await shot('message')
  const opened = await timed(async () => {
    await look.click()
    await mine.getByText('Read it all, then decide.').waitFor()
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
  const take = async (code, words, name) => {
    await write(code)
    await page.goto(`${app}/#/room/${encodeURIComponent(roomId)}`)
    await page.locator('.message').nth(1).waitFor()
    const update = page.getByRole('button', {name: 'Update “Birthday cake”'}).last()
    await update.scrollIntoViewIfNeeded()
    const took = await timed(async () => {
      await update.click()
      await mine.getByText('Read it all, then decide.').waitFor()
    })
    assert.ok(await shownCode() === code, 'all of the new code is shown')
    await shot(name)
    await settled()
    await mine.getByRole('button', {name: 'To the end'}).click()
    const button = mine.getByRole('button', {name: 'Update', exact: true})
    await until('the button to be in sight', () => button.evaluate(element => element.getBoundingClientRect().bottom <= innerHeight))
    await button.click()
    await cakes(words).waitFor()
    return took
  }
  const second = cake('🍰 a slice', 2_000_000)
  step(`a new version of 2 MB: shown after ${await take(second, '🍰 a slice', 'larger')}, and on`)
  const third = second.replace('🍰 a slice', '🧁 a cupcake').replace('// Flavour 10:', '// Another flavour, 10:')
  const compared = take(third, '🧁 a cupcake', 'compared')
  await mine.locator('ins').first().waitFor()
  assert.equal(await mine.locator('ins').count(), 2, 'of 2 MB only the lines that changed are new')
  step(`the next one, compared with 2 MB: shown after ${await compared}, and on`)

  await page.goto(`${app}/#/screen/extensions`)
  await mine.getByRole('button', {name: 'Send it to somebody'}).click()
  const sheet = page.getByRole('dialog', {name: 'Send “Birthday cake” to somebody'})
  await sheet.getByRole('button', {name: /Secret plans/}).click()
  await sheet.getByText('With this file').waitFor()
  await shot('send')
  await settled()
  await sheet.getByRole('button', {name: 'Send', exact: true}).click()
  await page.getByText('You have this version.').last().waitFor()
  await shot('sent')
  step('it goes on to somebody as a file')

  await context.setOffline(true)
  const started = await timed(async () => {
    await page.reload()
    await cakes('🧁 a cupcake').waitFor()
  })
  await context.setOffline(false)
  step(`it works without a connection, ${started} after achat was opened`)
}
