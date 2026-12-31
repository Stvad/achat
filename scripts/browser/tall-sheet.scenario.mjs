// What has to be in sight or in its place, which only a page can say. Most of it is about a sheet with more in it than the window has room for: it
// ends inside the window, its buttons are always in sight, and the rest scrolls. That goes by where things are, because Playwright scrolls to what
// it's told to press.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {addExtension, encryption, menuOf, openRoom, plainText, until} from './fixture.mjs'

const BACKGROUND = '#f3e9dc'
const LAST_LINE = '// The end of it'
const CODE = `/** @name Quiet colours */
export default ({themesFacet}) => themesFacet.of({id: 'quiet/colours', colours: {bg: {light: '${BACKGROUND}', dark: '#1a1512'}}})
${Array.from({length: 100}, (_, i) => `// ${i + 1}: something to read`).join('\n')}
${LAST_LINE}`
const SIZES = [[1700, 1400], [1200, 760], [1000, 420], [701, 500], [390, 844], [390, 500]]

const boxOf = async locator => {
  const {x, y, width, height} = await locator.boundingBox()
  return {top: y, bottom: y + height, middle: [x + width / 2, y + height / 2]}
}

/** Presses the place where it is, once it's what lies there: right after scrolling, the browser hasn't drawn it yet. */
const clickThere = async (page, locator) => {
  await until('it to be what lies in its place', () => locator.evaluate(element => {
    const {x, y, width, height} = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(x + width / 2, y + height / 2))
  }))
  await page.mouse.click(...(await boxOf(locator)).middle)
}

export const run = async ({page, app, gate, alice, bob, roomId, signIn, unlock, step, shot}) => {
  const [{room_id: another}] = await Promise.all(Array.from({length: 25}, (_, i) => alice.createRoom({name: `Room ${i + 1}`, initial_state: [encryption]})))
  await alice.sendTextMessage(another, 'a message that is much too long for one line of the list, whatever the phone')
  await page.goto(app)
  await signIn()
  await unlock()
  await addExtension(page, app, CODE)
  await until('all of achat to have its colour', () => page.evaluate(colour => document.documentElement.style.getPropertyValue('--bg').includes(colour), BACKGROUND))
  step('the colours of one’s own extension are those of all of achat')

  const sheet = page.getByRole('dialog', {name: 'Offer it to a conversation'})
  const offerButton = sheet.getByRole('button', {name: 'Offer it'})
  const assertInside = async (what, height, when) => {
    const {top, bottom} = await boxOf(what)
    assert.ok(top >= 0 && bottom <= height, `${when}: from ${top} to ${bottom} in a window of ${height}`)
  }
  const offerIt = async () => {
    await page.getByRole('region', {name: 'Your extensions'}).getByRole('button', {name: 'Change for whom'}).click()
    await page.getByRole('dialog', {name: 'For whom?'}).getByRole('button', {name: 'For everybody in a conversation'}).click()
  }
  /** Picks a conversation from the end of the list, as with a mouse. */
  const pickLast = async () => {
    await sheet.getByRole('button', {name: /Room/}).last().waitFor()
    await sheet.locator('[data-settling]').waitFor({state: 'detached'})
    await sheet.evaluate(element => element.scrollTo(0, element.scrollHeight))
    await clickThere(page, sheet.getByRole('button', {name: /Room/}).last())
    await sheet.locator('pre').waitFor()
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
    await page.keyboard.press('Escape')
    await sheet.waitFor({state: 'detached'})
  }
  step('whatever the window, a long sheet is inside it, and so are its buttons')

  const [width, height] = SIZES[0]
  await page.setViewportSize({width, height})
  await offerIt()
  await pickLast()
  await sheet.locator('[data-settling]').waitFor({state: 'detached'})
  gate.sendsToForbid = 1
  await clickThere(page, offerButton)
  await sheet.getByRole('alert').waitFor()
  await assertInside(sheet.getByRole('alert'), height, 'what went wrong')
  assert.equal(await sheet.evaluate(element => element.scrollTop), 0)
  await shot('refused')
  step('what goes wrong is said where the button is')
  await clickThere(page, sheet.getByRole('button', {name: 'Another conversation'}))
  await pickLast()
  await sheet.locator('[data-settling]').waitFor({state: 'detached'})
  await clickThere(page, offerButton)
  await sheet.waitFor({state: 'detached'})
  await until('the extension’s page of that conversation', async () => /\/extensions$/.test(page.url()))
  const there = page.getByRole('region', {name: 'Extensions', exact: true})
  await there.getByRole('heading', {name: 'Quiet colours'}).waitFor()
  await there.getByRole('status').getByText('On.', {exact: true}).waitFor()
  step('and a click where the button is offers it')

  await page.setViewportSize({width: 390, height: 844})
  await there.getByRole('button', {name: 'New version', exact: true}).click()
  await there.getByLabel('Its code').fill(CODE.replace(LAST_LINE, `// א 1 ב 2\n${LAST_LINE}`))
  await there.getByRole('button', {name: 'Next'}).click()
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

  await page.goto(`${app}/#/screen/new-group`)
  const box = page.getByLabel('Find a person')
  await box.fill(`@nobody-has-this:${alice.getDomain()}`)
  const answer = page.getByText('Nobody has the address')
  await answer.waitFor()
  await shot('nobody')
  assert.ok((await boxOf(answer)).top - (await boxOf(box)).bottom < 60, 'it isn’t at the end of the free room')
  step('in a new group, what’s said about an address stands right below it')

  await page.goto(`${app}/#/screen/extensions`)
  const mine = page.getByRole('region', {name: 'Your extensions'})
  await mine.getByRole('button', {name: 'Add an extension'}).click()
  await mine.getByLabel('Its code').fill(readFileSync('extensions/arrows.js', 'utf8'))
  await mine.getByRole('button', {name: 'Next'}).click()
  await mine.getByRole('button', {name: 'Turn on'}).click() // that it's on shows in the conversation: here the one from above can say so as well
  await mine.getByRole('button', {name: 'Add an extension'}).waitFor()
  await page.goto(`${app}/#/`)
  await openRoom(page, /Secret plans/)
  const theirs = page.locator('.happened .theirs').first()
  await theirs.waitFor()
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({colorScheme})
    assert.ok(await theirs.evaluate(name => getComputedStyle(name).color !== getComputedStyle(name.closest('.happened')).color), colorScheme)
  }
  await page.emulateMedia({colorScheme: null})
  step('what others chose looks different from achat’s own words beside it, whatever it says')

  const message = page.getByLabel('Message', {exact: true})
  const instead = page.locator('.instead q')
  // As somebody types at the end of a long text.
  await message.fill(Array.from({length: 12}, (_, i) => `line ${i}${i === 1 ? ' ->' : ''}`).join('\n'))
  await message.press('End')
  await page.keyboard.type(' and then..')
  const isInSight = text => instead.locator('mark', {hasText: text}).evaluate(mark => {
    const [words, own] = [mark.closest('q'), mark].map(each => each.getBoundingClientRect())
    return own.top >= words.top && own.bottom <= words.bottom
  })
  await instead.locator('mark', {hasText: '→'}).waitFor()
  await page.keyboard.type('.')
  await instead.locator('mark', {hasText: 'then…'}).waitFor()
  await page.getByText('with 2 changes').waitFor()
  assert.deepEqual([await isInSight('then…'), await isInSight('→')], [true, false])
  await shot('many-lines')
  for (let i = 0; i < 10; i++) await message.press('ArrowUp')
  await until('the one where the cursor is', () => isInSight('→'))
  step('of a long text that will be sent changed, it shows the change that’s being made')

  await message.fill('-> '.repeat(400))
  await instead.filter({hasText: '→ →'}).waitFor()
  await shot('long')
  assert.ok((await page.locator('.timeline').boundingBox()).height > 200)
  step('and even that leaves room for the conversation')
  await message.fill('')

  await bob.setDisplayName('Someone whose name goes on for longer than any line has room for')
  await plainText(bob, roomId, 'a long story, '.repeat(60))
  const about = (await menuOf(page, 'a long story')).locator('.quote')
  const [warning, quote] = await Promise.all([about.getByText('Not encrypted'), about].map(boxOf))
  assert.ok(warning.bottom <= quote.bottom && quote.bottom - quote.top < 100, `${JSON.stringify([warning, quote])}`)
  await shot('menu-warning')
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({state: 'detached'})
  step('the menu of a message has room for only a little of it, and all of its warning')

  await bob.sendTextMessage(roomId, 'the ferry goes at nine\nand nobody waits')
  const ferry = page.locator('.message', {hasText: 'the ferry goes at nine'})
  await ferry.waitFor()
  await (await menuOf(page, 'the ferry goes at nine')).getByRole('button', {name: 'Forward', exact: true}).click()
  const pick = page.getByRole('region', {name: 'Forward to'}).getByRole('button', {name: /Room 1\b.*much too long/s})
  assert.ok(await pick.locator('.room-name').evaluate(({clientWidth, scrollWidth}) => clientWidth >= scrollWidth), 'the name stays readable beside a long message')
  await pick.click()
  await until('the text box', async () => await message.inputValue() === '> the ferry goes at nine\n> and nobody waits\n')
  await message.click({position: {x: 14, y: 12}})
  assert.ok(await message.evaluate(({selectionStart}) => selectionStart) < 25, 'a tap puts the cursor where it is')
  await page.goBack()
  await ferry.waitFor()
  await page.goForward()
  await ferry.waitFor({state: 'detached'})
  await message.waitFor()
  assert.ok(await message.evaluate(box => box !== document.activeElement), 'opening a chat leaves the focus where it was')
  await page.goBack()
  await ferry.waitFor()
  step('what’s forwarded as a text waits in the text box, where a tap puts the cursor, and going back leads to where it was')

  await page.setViewportSize({width: 1280, height: 800})
  const plus = page.getByRole('button', {name: 'Photos, files and more'})
  const menu = page.getByRole('dialog', {name: 'Send', exact: true})
  await plus.press('Enter')
  await menu.getByRole('button', {name: 'Photos and videos'}).waitFor()
  const [above, below] = await Promise.all([menu, plus].map(each => each.boundingBox()))
  assert.ok(above.y + above.height <= below.y && Math.abs(above.x - below.x) < 3, `${JSON.stringify([above, below])}`)
  await menu.getByRole('button', {name: 'Your location'}).press('Enter')
  const where = page.getByRole('dialog', {name: 'Send your location'})
  await where.waitFor()
  await page.keyboard.press('Escape')
  await where.waitFor({state: 'detached'})
  await until('the plus to have the focus back', () => plus.evaluate(element => element === document.activeElement))
  step('on a computer the menu beside the text box opens at its button, which has the focus again after what it led to')
}
