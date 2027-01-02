// The sheets and the code of an extension, with more in them than the window has room for: a sheet ends inside the window, its buttons are always in sight,
// and the rest scrolls. That goes by where things are, because Playwright scrolls to what it's told to press.
import assert from 'node:assert/strict'
import {addExtension, inTens, openRoom, press, until, untilNextPress} from './fixture.mjs'
import {boxOf, lies} from './inSight.mjs'
import * as texts from '../../src/features/extensions/texts.ts'

export const everyFewHours = 'what’s in sight: a fault shows at once'

const LAST_LINE = '// The end of it'
const CODE = `/** @name Quiet */
export default ({themesFacet}) => themesFacet.of({id: 'quiet', colours: {line: '#888888'}})
${Array.from({length: 100}, (_, i) => `// ${i + 1}: something to read`).join('\n')}
${LAST_LINE}`
const LONG = `/** @name Long one */\nexport default () => [\n${Array.from({length: 100}, (_, i) => `  // line ${i + 1}`).join('\n')}\n]\n// End`
/** The lowest one, the narrowest that isn't a phone's, and a phone with its keyboard. Any other has only more room. */
const SIZES = [[1200, 420], [701, 500], [390, 500]]

/** Presses the place where it is, once it's what lies there: right after scrolling, the browser hasn't drawn it yet. */
const clickThere = async (page, locator) => {
  await until('it to be what lies in its place', () => locator.evaluate(element => {
    const {x, y, width, height} = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(x + width / 2, y + height / 2))
  }))
  await page.mouse.click(...(await boxOf(locator)).middle)
}

export const run = async ({page, app, gate, alice, bob, roomId, signIn, unlock, step, shot}) => {
  await inTens(12, i => alice.createRoom({name: `Room ${i + 1}`}))
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  await bob.sendTextMessage(roomId, `\`\`\`\n${LONG}\n\`\`\``)
  const look = page.getByRole('link', {name: texts.takeALook})
  await look.waitFor()
  const looking = page.getByRole('region', {name: texts.addAnExtension})
  const add = looking.getByRole('button', {name: texts.add, exact: true})
  for (const [width, height] of SIZES) {
    const size = `${width} × ${height}`
    await page.setViewportSize({width, height})
    await look.press('Enter')
    await looking.getByRole('heading', {name: texts.askAdd('Long one')}).waitFor()
    await looking.locator('[data-settling]').waitFor({state: 'detached'})
    const toTheEnd = looking.getByRole('button', {name: texts.skipToEnd})
    const pre = looking.locator('pre').first()
    await press(looking.getByRole('button', {name: texts.showCode}))
    assert.deepEqual([await lies(toTheEnd), await lies(add)], [true, false], `the way past long code is in sight, ${size}`)
    assert.equal((await pre.innerText()).trim(), LONG, 'and nothing of the code is hidden')
    if (width === 1200) assert.ok((await pre.boundingBox()).width > 700, `its lines have room, ${size}`)
    await shot(`long-${width}-${height}`)
    await clickThere(page, toTheEnd)
    await until(`the warnings to be in sight, the one about who sent it too, ${size}`, async () => {
      // The second if his key came later than the message, by way of another device.
      const [who, danger] = await Promise.all([looking.getByText(texts.maybeInTheirName).or(looking.getByText(/^Unlocked later/)).first().boundingBox(), looking.locator('.danger').first().boundingBox()])
      return who.y >= 0 && who.y < danger.y && danger.y < height
    })
    await looking.getByRole('button', {name: texts.notNow}).focus() // as Tab does
    await until('the button to be in sight', () => lies(add))
    await looking.getByRole('button', {name: texts.notNow}).click()
    await look.waitFor()
  }
  step('with long code, the way past it stays in sight, and one press leads to what there is to decide')

  await addExtension(page, app, CODE)
  const mine = page.getByRole('region', {name: texts.yourExtensions})
  const sheet = page.getByRole('dialog', {name: texts.shareWithAChat})
  const offerButton = sheet.getByRole('button', {name: texts.share})
  const assertInside = async (what, height, when) => {
    const {top, bottom} = await boxOf(what)
    assert.ok(top >= 0 && bottom <= height, `${when}: from ${top} to ${bottom} in a window of ${height}`)
  }
  const offerIt = async () => {
    const line = mine.getByRole('button', {name: /^“Quiet”/})
    if (await line.getAttribute('aria-expanded') === 'false') await press(line)
    await mine.getByRole('button', {name: texts.change, exact: true}).click()
    await page.getByRole('dialog', {name: texts.whoShouldHaveIt}).getByRole('button', {name: texts.everyoneInAChat}).click()
  }
  /** Picks a conversation from the end of the list, as with a mouse. */
  const pickLast = async () => {
    await sheet.getByRole('button', {name: /Room/}).last().waitFor()
    await sheet.locator('[data-settling]').waitFor({state: 'detached'})
    await sheet.evaluate(element => element.scrollTo(0, element.scrollHeight))
    await clickThere(page, sheet.getByRole('button', {name: /Room/}).last())
    await press(sheet.getByRole('button', {name: texts.showCode}))
    await sheet.locator('pre').waitFor()
    await sheet.evaluate(element => element.scrollTo(0, 0))
  }

  for (const [width, height] of SIZES) {
    const size = `${width} × ${height}`
    await page.setViewportSize({width, height})
    await page.goto(`${app}/#/screen/extensions`)
    await offerIt()
    await sheet.getByRole('button', {name: /Room/}).last().waitFor()
    await assertInside(sheet, height, `the list, ${size}`)
    await pickLast()
    await shot(`begins-${width}-${height}`)
    await assertInside(sheet, height, `the sheet, ${size}`)
    await assertInside(offerButton, height, `the button, ${size}`)
    assert.equal(await sheet.evaluate(element => element.scrollTop), 0, `it begins at its beginning, ${size}`)
    await sheet.evaluate(element => element.scrollTo(0, element.scrollHeight))
    await shot(`ends-${width}-${height}`)
    await assertInside(offerButton, height, `the button at the end, ${size}`)
    const [code, button] = [await boxOf(sheet.locator('pre')), await boxOf(offerButton)]
    assert.ok(code.bottom <= button.top, `the last line isn’t under the button, ${size}`)
    if (width === 390) break // it's what the next steps go on with
    await page.keyboard.press('Escape')
    await sheet.waitFor({state: 'detached'})
  }
  step('whatever the window, a long sheet is inside it, and so are its buttons')

  await sheet.evaluate(element => element.scrollTo(0, 0))
  await sheet.locator('[data-settling]').waitFor({state: 'detached'})
  gate.sendsToForbid = 1
  await clickThere(page, offerButton)
  const pressedAt = Date.now()
  await sheet.getByRole('alert').waitFor()
  await assertInside(sheet.getByRole('alert'), SIZES.at(-1)[1], 'what went wrong')
  assert.equal(await sheet.evaluate(element => element.scrollTop), 0)
  await shot('refused')
  step('what goes wrong is said where the button is')
  await untilNextPress(pressedAt)
  await clickThere(page, offerButton)
  await sheet.waitFor({state: 'detached'})
  await until('the extension’s page of that conversation', async () => /\/extensions$/.test(page.url()))
  const there = page.getByRole('region', {name: texts.extensions, exact: true})
  await there.getByRole('heading', {name: 'Quiet'}).waitFor()
  await there.getByRole('status').getByText(texts.states.on, {exact: true}).waitFor()
  step('and a click where the button is offers it')

  await there.getByRole('button', {name: texts.editCode, exact: true}).click()
  await there.getByRole('textbox', {name: texts.code}).fill(CODE.replace(LAST_LINE, `// א 1 ב 2\n${LAST_LINE}`))
  await there.getByRole('button', {name: texts.next}).click()
  const places = await there.locator('.changes ins', {hasText: 'א'}).evaluate(line => {
    const text = [...line.childNodes].findLast(({nodeType}) => nodeType === Node.TEXT_NODE)
    return ['א', '1', 'ב', '2'].map(letter => {
      const range = document.createRange()
      range.setStart(text, text.data.indexOf(letter))
      range.setEnd(text, text.data.indexOf(letter) + 1)
      return range.getBoundingClientRect().left
    })
  })
  assert.ok(places.every((left, i) => i === 0 || left > places[i - 1]), `from left to right: ${places}`)
  step('in what changed in an extension, each character is where it is in the file, whatever the script')
}
