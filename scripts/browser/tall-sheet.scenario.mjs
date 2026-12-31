// What has to be in sight or in its place, which only a page can say. Most of it is about a sheet with more in it than the window has room for: it
// ends inside the window, its buttons are always in sight, and the rest scrolls. That goes by where things are, because Playwright scrolls to what
// it's told to press.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {addExtension, encryption, openRoom, openSettings, until} from './fixture.mjs'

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

export const run = async ({page, app, gate, alice, bob, signIn, unlock, step, shot}) => {
  await Promise.all(Array.from({length: 25}, (_, i) => alice.createRoom({name: `Room ${i + 1}`, initial_state: [encryption]})))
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

  await page.setViewportSize({width: 1200, height: 800})
  await page.goto(`${app}/#/screen/new`)
  assert.ok((await page.getByRole('region', {name: 'New chat'}).boundingBox()).width < 400, 'in its own column, where no conversation can cover it')
  await page.setViewportSize({width: 390, height: 844})
  const kims = ['@kim:example.com', '@kim:a-server-with-quite-a-long-name.example.org'].map(user_id => ({user_id, display_name: 'Kim', avatar_url: null}))
  gate.meddle = async ({path}) => /\/user_directory\/search/.test(path) ? {status: 200, json: {limited: false, results: kims}} : undefined
  await page.getByLabel('Find a person').fill('kim')
  const addresses = page.locator('.person-row').filter({hasText: 'Kim'}).locator('small')
  await until('both of them', async () => await addresses.count() === kims.length)
  await shot('same-name')
  assert.ok(await addresses.evaluateAll(all => all.every(each => each.scrollWidth <= each.clientWidth)))
  gate.meddle = null
  step('starting a chat stays beside the conversation on a wide screen, and of people with the same name each address shows whole')

  const {room_id: noise} = await bob.createRoom({name: 'x'.repeat(4000), creation_content: {type: 'm.space'}})
  await bob.invite(noise, alice.getUserId(), 'y'.repeat(4000))
  await page.goto(`${app}/#/`)
  const invitation = page.getByRole('complementary', {name: 'Invitation to a space'})
  await invitation.getByText('yyyy').waitFor()
  await shot('long-invitation')
  assert.ok((await invitation.boundingBox()).height < 330, 'it leaves room for the rooms')
  assert.equal(await invitation.evaluate(({scrollWidth, clientWidth}) => scrollWidth > clientWidth), false)
  await invitation.getByRole('button', {name: 'Decline'}).click()
  await invitation.waitFor({state: 'detached'})
  await until('it to be declined', async () => (await bob.getStateEvent(noise, 'm.room.member', alice.getUserId())).membership === 'leave')
  step('what a stranger calls a space doesn’t push the rooms away')

  const you = (await openSettings(page)).getByRole('region', {name: 'You'})
  const pick = you.getByLabel('Add a picture')
  await pick.setInputFiles({name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('no picture')})
  await you.getByRole('alert').getByText('isn’t a picture').waitFor()
  await pick.setInputFiles('public/icon-192.png')
  await until('the picture', () => you.locator('img').evaluate(image => image.naturalWidth === 192).catch(() => false))
  assert.match((await bob.getProfileInfo(alice.getUserId())).avatar_url, /^mxc:/)
  step('a picture of one’s own is cut and shown, and what isn’t one is refused')

  await page.goto(`${app}/#/screen/extensions`)
  const mine = page.getByRole('region', {name: 'Your extensions'})
  await mine.getByRole('button', {name: 'Add an extension'}).click()
  await mine.getByLabel('Its code').fill(readFileSync('extensions/arrows.js', 'utf8'))
  await mine.getByRole('button', {name: 'Next'}).click()
  await mine.getByRole('button', {name: 'Turn on'}).click() // that it's on shows in the conversation: here the one from above can say so as well
  await mine.getByRole('link', {name: 'Back to rooms'}).click()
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
}
