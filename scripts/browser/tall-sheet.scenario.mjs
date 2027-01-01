// What has to be in sight or in its place, which only a page can say. Most of it is about a sheet with more in it than the window has room for: it
// ends inside the window, its buttons are always in sight, and the rest scrolls. That goes by where things are, because Playwright scrolls to what
// it's told to press.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {addExtension, device, encryption, menuOf, openRoom, openSettings, plainText, post, pressLong, until, verify} from './fixture.mjs'
import {contrastOfSigns} from './signs.mjs'

export const everyFewHours = 'what’s in sight: a fault shows at once'

const BACKGROUND = '#f3e9dc'
const LAST_LINE = '// The end of it'
const CODE = `/** @name Quiet colours */
export default ({themesFacet}) => themesFacet.of({id: 'quiet/colours', colours: {bg: {light: '${BACKGROUND}', dark: '#1a1512'}}})
${Array.from({length: 100}, (_, i) => `// ${i + 1}: something to read`).join('\n')}
${LAST_LINE}`
const LONG = `/** @name Long one */\nexport default () => [\n${Array.from({length: 100}, (_, i) => `  // line ${i + 1}`).join('\n')}\n]\n// End`
// Without a grey: Evening's can't be read on this, so in that room this one is left out.
const NIGHT = `/** @name Night */
export default ({themesFacet}) => themesFacet.of({id: 'night', colours: {bg: '#101010', panel: '#141414', mine: '#1a1a1a', ink: '#eeeeee', accent: '#f4e6d8', 'on-accent': '#111111'}})`
/** So near to each other that it's just let through. achat's own red and green couldn't be read on any of it. */
const FAINT = `/** @name Faint */
export default ({themesFacet}) => themesFacet.of({id: 'faint/colours', colours: {
  bg: {light: '#8f949a', dark: '#54595e'}, panel: {light: '#999fa5', dark: '#5b6065'}, mine: {light: '#949aa6', dark: '#525a66'}, ink: {light: '#33383d', dark: '#c9cdd1'},
  quiet: {light: '#363b40', dark: '#c4c8cc'}, accent: {light: '#23404f', dark: '#b5d0dc'}, 'on-accent': {light: '#cfd5da', dark: '#2b3034'},
}})`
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

export const run = async ({page, app, gate, homeserver, me, alice, bob, roomId, signIn, unlock, step, shot}) => {
  const [{room_id: another}] = await Promise.all(Array.from({length: 25}, (_, i) => alice.createRoom({name: `Room ${i + 1}`, initial_state: [encryption]})))
  await alice.sendTextMessage(another, 'a message that is much too long for one line of the list, whatever the phone')
  const {room_id: tent} = await alice.createRoom({name: 'Tent', invite: [bob.getUserId()], is_direct: true, initial_state: [encryption]})
  await bob.joinRoom(tent)
  await alice.setAccountData('m.direct', {[bob.getUserId()]: [tent]})
  const {event_id: tarp} = await alice.sendTextMessage(tent, 'The tent is dry again, and I’ve put it next to the door with the poles and the big blue tarp')
  // The mark for what was read has a colour of its own.
  const readUpTo = (room, id) => post(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(room)}/receipt/m.read/${encodeURIComponent(id)}`, bob.getAccessToken())
  await readUpTo(tent, tarp)
  const {room_id: space} = await alice.createRoom({name: 'Summer', creation_content: {type: 'm.space'}})
  const {room_id: group} = await alice.createRoom({name: 'Lake house', invite: [bob.getUserId()]})
  await bob.joinRoom(group)
  // Somebody else's message, so that the face under it has to get across to the other side.
  const cleo = await device(homeserver, `cleo-of-${me}`, {register: true})
  await alice.invite(group, cleo.getUserId())
  await cleo.joinRoom(group)
  const {event_id: nine} = await (await plainText(cleo, group, 'Nine is fine')).json()
  await readUpTo(group, nine)
  cleo.stopClient()
  await page.goto(app)
  await signIn()
  await unlock()
  // Encrypted: the picker says of others that they aren't, in place of the last words.
  const row = (where, name) => where.locator('.rooms > li', {hasText: name})
  const markOf = where => row(where, 'Tent').getByRole('img', {name: 'Yours, read'})
  await markOf(page).waitFor()
  const [words, when] = await Promise.all(['.preview', '.room-when'].map(part => row(page, 'Tent').locator(part).boundingBox()))
  assert.ok(words.x + words.width >= when.x + when.width - 1, 'the words go on under the time')
  assert.ok(words.y >= when.y + when.height - 2, 'and don’t cover it')
  step('in the list, a long message has the whole width of its row')

  const looks = where => markOf(where).locator('svg').evaluate(svg => {
    const {width, height, fill, stroke} = getComputedStyle(svg)
    return {width, height, fill, stroke}
  })
  const inList = await looks(page)
  await page.evaluate(id => { location.hash = `#/screen/space-add/${encodeURIComponent(id)}` }, space)
  const picker = page.getByRole('region', {name: 'Add a room'})
  await markOf(picker).waitFor()
  await shot('picker')
  assert.deepEqual(await looks(picker), inList)
  await page.goto(`${app}/#/`)
  step('where one picks a conversation, the marks look as in the list')

  await page.setViewportSize({width: 1280, height: 800})
  await openRoom(page, /Lake house/)
  const face = page.locator('.message', {hasText: 'Nine is fine'}).getByRole('button', {name: /^Seen by bob/})
  await face.waitFor()
  await until('his face at the right end', async () => { const {x, width} = await face.boundingBox(); return 1280 - x - width < 40 })
  await shot('face-at-the-end')
  await page.setViewportSize({width: 390, height: 844})
  await page.goto(`${app}/#/`)
  step('who has read somebody else’s message shows at the right end, however wide the window is')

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
  const ownPicture = you.getByLabel('Add a picture')
  await ownPicture.setInputFiles({name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('no picture')})
  await you.getByRole('alert').getByText('isn’t a picture').waitFor()
  await ownPicture.setInputFiles('public/icon-192.png')
  await until('the picture', () => you.locator('img').evaluate(image => image.naturalWidth === 192).catch(() => false))
  assert.match((await bob.getProfileInfo(alice.getUserId())).avatar_url, /^mxc:/)
  step('a picture of one’s own is cut and shown, and what isn’t one is refused')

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

  await bob.sendTextMessage(roomId, `\`\`\`\n${LONG}\n\`\`\``)
  const look = page.getByRole('button', {name: 'Look at this extension'})
  await look.waitFor()
  const turnOn = mine.getByRole('button', {name: 'Turn on'})
  const lies = where => where.evaluate(element => {
    const {top, bottom, left, right} = element.getBoundingClientRect()
    return top >= 0 && bottom <= innerHeight && element.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))
  })
  for (const [width, height] of SIZES) {
    const size = `${width} × ${height}`
    await page.setViewportSize({width, height})
    await look.press('Enter')
    await mine.getByRole('heading', {name: 'Long one'}).waitFor()
    await mine.locator('[data-settling]').waitFor({state: 'detached'})
    const toTheEnd = mine.getByRole('button', {name: 'To the end'})
    assert.deepEqual([await lies(toTheEnd), await lies(turnOn.first())], [true, false], `what says that there’s something to decide is in sight, ${size}`)
    const pre = mine.locator('pre').first()
    assert.equal((await pre.innerText()).trim(), LONG, 'and nothing of the code is hidden')
    if (width >= 1200) assert.ok((await pre.boundingBox()).width > 700, `its lines have room, ${size}`)
    await shot(`long-${width}-${height}`)
    await clickThere(page, toTheEnd)
    await until(`the warnings to be in sight, the one about who sent it too, ${size}`, async () => {
      // The second if his key came later than the message, by way of another device.
      const [who, danger] = await Promise.all([mine.getByText(/^(You haven’t verified|Unlocked later)/).first().boundingBox(), mine.locator('.danger').first().boundingBox()])
      return who.y >= 0 && who.y < danger.y && danger.y < height
    })
    await mine.getByRole('button', {name: 'Cancel'}).focus() // as Tab does
    await until('the button to be in sight', () => lies(turnOn.first()))
    await mine.getByRole('button', {name: 'Cancel'}).click()
    await look.waitFor()
  }
  step('with long code, what there is to decide stays in sight, and one press leads there')

  await page.setViewportSize({width: 390, height: 844})
  const {room_id: evening} = await bob.createRoom({name: 'In the evening', invite: [alice.getUserId()]})
  await alice.joinRoom(evening)
  await bob.sendTextMessage(evening, 'shall we?')
  const {event_id: event} = await bob.sendEvent(evening, 'm.room.message', {msgtype: 'm.notice', body: 'Added', 'dev.achat.extension': {source: readFileSync('extensions/evening.js', 'utf8')}})
  await bob.sendStateEvent(evening, 'dev.achat.room.extension', {event}, 'evening')
  await page.emulateMedia({colorScheme: 'light'})
  await page.goto(`${app}/#/room/${encodeURIComponent(evening)}/extensions`)
  const colourOf = selector => page.locator(selector).evaluate(element => getComputedStyle(element).backgroundColor)
  const before = await colourOf('body')
  await there.getByRole('button', {name: 'Turn on'}).click()
  await there.getByRole('status').getByText('On.', {exact: true}).waitFor()
  await there.getByRole('button', {name: 'Back to the conversation'}).click()
  await until('the new colours', async () => await colourOf('.room') === 'rgb(251, 238, 224)')
  assert.equal(await colourOf('body'), before, 'only in the room')
  await shot('evening')
  await page.emulateMedia({colorScheme: 'dark'})
  await until('the dark ones', async () => await colourOf('.room') === 'rgb(29, 21, 18)')
  await shot('evening-dark')
  const coloursOf = locator => locator.evaluate(element => { const {color, backgroundColor} = getComputedStyle(element); return [color, backgroundColor] })
  assert.deepEqual(await coloursOf(page.locator('.conversation .trust.warning').first()), ['rgb(240, 160, 142)', 'rgba(0, 0, 0, 0)'], 'that it isn’t encrypted stands on the header, in achat’s own red where that can be read')
  assert.deepEqual(await coloursOf(page.getByRole('link', {name: 'Extensions that are on'})), ['rgb(240, 168, 115)', 'rgba(0, 0, 0, 0)'], 'the way to the extensions stands on the header, in the colour of its other buttons')
  step('one gives its room other colours, for light and dark, and leaves the rest as it was')

  await page.emulateMedia({colorScheme: 'light'})
  await addExtension(page, app, NIGHT)
  await until('the person’s own colours', async () => await colourOf('body') === 'rgb(16, 16, 16)')
  await openRoom(page, /In the evening/)
  await until('the room’s colours', async () => await colourOf('.room') === 'rgb(251, 238, 224)')
  await shot('two-themes')
  assert.equal((await coloursOf(page.locator('.conversation .bar .name')))[0], 'rgb(34, 36, 31)', 'nothing of a theme that was left out')
  const bars = selector => page.locator(selector).first().evaluate(element => getComputedStyle(element).scrollbarColor)
  assert.notEqual(await bars('.timeline'), await bars('html'), 'nor in the scrollbar')
  step('a theme that doesn’t go with the room’s leaves nothing behind in there')

  await page.goto(`${app}/#/room/${encodeURIComponent(roomId)}`)
  const {room_id: openId} = await alice.createRoom({name: 'Open to all'})
  await verify(alice, bob)
  const {event_id: clear} = await (await plainText(bob, roomId, 'nobody encrypted this')).json()
  const answering = body => ({msgtype: 'm.text', body, 'm.relates_to': {'m.in_reply_to': {event_id: clear}}})
  await bob.sendEvent(roomId, 'm.room.message', answering('his answer'))
  await alice.sendEvent(roomId, 'm.room.message', answering('her answer'))
  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.notice', body: 'four', 'dev.achat.by_extension': {name: 'Sums'}})
  await page.getByText('Sent by an extension “Sums”').waitFor()
  gate.sendsToForbid = 1
  await message.fill('this can’t go out')
  await page.getByRole('button', {name: 'Send', exact: true}).click()
  await page.locator('.not-sent').waitFor()
  await addExtension(page, app, FAINT)
  await openRoom(page, /Secret plans/)
  await page.locator('.not-sent').waitFor()
  await page.locator('.message.mine', {hasText: 'her answer'}).locator('.quote .trust').waitFor()
  const assertReadable = async places => {
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({colorScheme})
      const found = await contrastOfSigns(page)
      for (const place of places) assert.ok(place in found, `${place} is among ${Object.keys(found)}`)
      for (const [place, contrast] of Object.entries(found)) assert.ok(contrast >= 4.5, `${place}, ${colorScheme}: ${contrast.toFixed(2)}`)
      await shot(`signs-${places[0].replaceAll(' ', '-')}-${colorScheme}`)
    }
  }
  await assertReadable(['theirs trust', 'theirs quote trust', 'mine quote trust', 'theirs by-extension', 'mine not-sent'])
  await pressLong(page, page.locator('.message', {hasText: 'nobody encrypted this'}).first().locator('.bubble'))
  await assertReadable(['theirs sheet quote trust'])
  await page.getByRole('dialog').getByRole('button', {name: 'Forward'}).click()
  await page.locator('.pick .encryption').first().waitFor()
  await assertReadable(['encryption'])
  await page.goto(`${app}/#/room/${encodeURIComponent(roomId)}/about`)
  await page.locator('.panel .verified-sign').waitFor()
  await assertReadable(['verified-sign'])
  await page.goto(`${app}/#/room/${encodeURIComponent(openId)}`)
  await page.locator('.conversation .bar .trust').waitFor()
  await assertReadable(['bar trust'])
  await page.emulateMedia({colorScheme: null})
  step('with a theme that has hardly any contrast, small signs can be read on what’s behind them, wherever they stand')

  await page.setViewportSize({width: 390, height: 844})
  await page.clock.install()
  await page.goto(`${app}/#/room/${encodeURIComponent(evening)}`)
  await page.reload()
  await (await menuOf(page, 'shall we?')).getByRole('button', {name: 'Remind me'}).click()
  await page.getByRole('region', {name: 'Remind me'}).getByRole('button', {name: /In an hour/}).click()
  await page.locator('.message', {hasText: 'shall we?'}).getByRole('link', {name: /⏰/}).waitFor()
  await page.clock.fastForward('01:01:00')
  const due = page.getByRole('main').getByRole('complementary', {name: 'Reminder'})
  await due.waitFor()
  await page.locator('.room-banners[data-settling]').waitFor({state: 'detached'})
  await shot('reminder')
  assert.ok(await lies(due.getByRole('button').first()))
  assert.deepEqual(await due.evaluate(banner => {
    banner.parentElement.setAttribute('data-settling', '')
    const hit = [banner.querySelector('button'), banner].map(element => {
      const {x, y, width, height} = element.getBoundingClientRect()
      return document.elementFromPoint(x + width / 2, y + height / 2) === banner
    })
    banner.parentElement.removeAttribute('data-settling')
    return hit
  }), [true, true])
  step('while what lies over the conversation takes no taps, they don’t reach what’s behind it')
}
