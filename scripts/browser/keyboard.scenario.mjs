// With a real keyboard, on a computer: what has the focus, what a browser writes of a key, and whether one sees where one is. Which key does what is
// in shortcuts.test.tsx, Jump.test.tsx, typeAnywhere.test.tsx and useSuggestions.test.tsx.
import assert from 'node:assert/strict'
import {fillSignIn, inConversation, PASSWORD, plainText, post, press, until} from './fixture.mjs'
import * as texts from '../../src/features/extensions/texts.ts'

export const everyFewHours = 'which key does what, and which chat has the text box, has fast tests, and all of it works without keys'

/** Keys of one's own, and what writes or shows something only once the test says so. */
const OWN = `/** @name Own keys */
const told = async what => { while (!(what in document.body.dataset)) await new Promise(resolve => setTimeout(resolve, 20)) }
export default ({actionsFacet, shortcutKeysFacet}) => [
  shortcutKeysFacet.of({id: 'edit-last', keys: 'ArrowUp'}),
  shortcutKeysFacet.of({id: 'to-messages', keys: 'Mod+ArrowUp'}),
  actionsFacet.of({about: 'openRoom', id: 'soon', label: 'Say soon', keys: 'Mod+Shift+E', run: async ({write}) => {
    await told('go')
    write('soon ')
  }}),
  actionsFacet.of({about: 'app', id: 'weather', label: 'Weather', run: async ({show}) => {
    await told('sunny')
    show({label: 'Sunny', Component: () => 'Sunny all day'})
    document.body.dataset.done = ''
  }}),
]`

export const run = async ({context, app, gate, me, alice, bob, step, shot}) => {
  const rooms = ['Canoe', 'Boat', 'Anchor'] // the last one is the first in the list
  const ids = await Promise.all(rooms.map(async name => {
    const {room_id: id} = await alice.createRoom({name, invite: [bob.getUserId()]})
    await bob.joinRoom(id)
    return id
  }))
  for (const [i, name] of rooms.entries()) await plainText(bob, ids[i], `welcome to ${name}`)
  const anchor = ids[2]

  const browserName = context.browser().browserType().name()
  /** Playwright's WebKit on a Mac undoes everything at once, in a page without achat too. */
  const canUndo = process.platform !== 'darwin' || browserName !== 'webkit'
  const page = await (await context.browser().newContext({viewport: {width: 1280, height: 800}})).newPage()
  await page.goto(app)
  await fillSignIn(page, gate.url, me)
  // Just after signing in, the list has the rooms before it knows their last messages, and so their order.
  await until('the rooms in their order', async () => (await page.locator('.rooms .preview').allTextContents()).slice(0, 3).join() === 'welcome to Anchor,welcome to Boat,welcome to Canoe'
    && !(await page.locator('.rooms time').allTextContents()).includes(''))

  const mod = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform)) ? 'Meta' : 'Control'
  const {keyboard} = page
  const main = page.locator('.conversation')
  const textBoxOf = where => where.locator('.composer > textarea') // the other one is for a file's caption
  const box = textBoxOf(main)
  const hasFocus = locator => locator.evaluate(element => element === document.activeElement).catch(() => false)
  const isOpen = room => page.getByRole('main').getByRole('heading', {name: room}).waitFor()
  const isIn = async (room, where = box) => {
    await isOpen(room)
    await until(`the focus to be in the text box of ${room}`, () => hasFocus(where))
      .catch(async error => { throw new Error(`${error.message}. It’s in ${await page.evaluate(() => document.activeElement.outerHTML.slice(0, 200))}`) })
  }
  const says = (words, where = box) => until(`“${words}” in the text box`, async () => await where.inputValue() === words)
    .catch(async error => { throw new Error(`${error.message}, but “${await where.inputValue()}”`) })
  const link = name => page.locator('.rooms').getByRole('link', {name})
  const sentIn = id => bob.getRoom(id).getLiveTimeline().getEvents().flatMap(event => (event.getSender() === alice.getUserId() && event.getType() === 'm.room.message' ? [event.getContent().body] : []))

  await link(/Anchor/).click()
  await box.waitFor()
  assert.equal(await hasFocus(box), false, 'a click in the list leaves the focus alone')
  await keyboard.type('Hello Bob')
  await says('Hello Bob')
  await shot('typed', page)
  await keyboard.press('Enter')
  await until('Bob to have it', () => sentIn(anchor).includes('Hello Bob'))
  await inConversation(page, 'Hello Bob').click()
  await keyboard.type('and more')
  await says('and more')
  await keyboard.press(`${mod}+a`)
  await keyboard.press(`${mod}+x`)
  await says('')
  await inConversation(page, 'Hello Bob').click()
  await keyboard.press(`${mod}+v`)
  await says('and more')
  await box.fill('')
  step('after a click on a chat or a message, what’s typed or pasted is written there, from the first letter on')

  // As on a slow computer: the address is the other chat's already, and the one from before is still on the screen.
  await inConversation(page, 'Hello Bob').click()
  await page.evaluate(() => addEventListener('hashchange', event => {
    event.stopImmediatePropagation()
    setTimeout(() => dispatchEvent(new HashChangeEvent('hashchange')), 200)
  }, {capture: true, once: true}))
  await link(/Boat/).click()
  await keyboard.type('for the ', {delay: 30})
  await isOpen('Boat')
  await keyboard.type('boat')
  await until('the end of it to be written there', async () => /boat$/.test(await box.inputValue()) && 'for the boat'.endsWith(await box.inputValue()))
  await box.fill('')
  await link(/Anchor/).click()
  await isOpen('Anchor')
  assert.equal(await box.inputValue(), '', 'none of it got into the chat from before')
  assert.deepEqual(sentIn(anchor), ['Hello Bob'])
  step('what’s typed while another chat opens never gets into the one from before')

  await keyboard.press(`${mod}+2`)
  await isIn('Boat')
  await keyboard.press('Alt+ArrowDown')
  await isIn('Canoe')
  await keyboard.press('Alt+ArrowUp')
  await isIn('Boat')
  await keyboard.down(mod)
  await page.locator('.place-keys').first().waitFor()
  assert.equal(await page.locator('.place-keys').count(), 4)
  await shot('numbers', page)
  await keyboard.press('1')
  await keyboard.up(mod)
  await isIn('Anchor')
  await page.locator('.place-keys').first().waitFor({state: 'detached'})
  step('⌘ or Ctrl with a number, and ⌥ or Alt with an arrow, go to a conversation, ready to write')

  const jump = page.getByRole('dialog', {name: 'Go to'})
  const inJump = name => jump.getByRole('button', {name})
  const ask = async words => {
    await keyboard.press(`${mod}+k`)
    await jump.waitFor()
    await keyboard.type(words)
  }
  await ask('cano')
  await jump.getByRole('link', {name: /Canoe/}).first().waitFor()
  await shot('jump', page)
  await keyboard.press('Enter')
  await isIn('Canoe')
  await ask('')
  await keyboard.press('ArrowDown')
  assert.equal(await page.evaluate(() => document.activeElement.querySelector('.room-name')?.textContent), 'Boat', 'the first is chosen without an arrow')
  await keyboard.press('ArrowUp')
  await keyboard.press('Enter')
  await isIn('Anchor')
  await ask('bob-')
  const shared = jump.getByRole('region', {name: 'People'}).locator('a.chip')
  await shared.nth(1).waitFor()
  const [left, right] = await Promise.all([0, 1].map(nth => shared.nth(nth).boundingBox()))
  assert.equal(left.y, right.y, 'the groups shared with somebody stand side by side, not each in a row of its own')
  await shot('jump-people', page)
  await keyboard.press(`${mod}+k`) // Escape would only empty the field in Chromium
  await jump.waitFor({state: 'detached'})
  await isIn('Anchor')
  step('⌘K finds a conversation, and without a word leads back to the one before')

  const stranger = `stranger-${bob.getUserIdLocalpart()}`
  assert.ok((await post(`${bob.baseUrl}/_matrix/client/v3/register`, null, {username: stranger, password: PASSWORD, auth: {type: 'm.login.dummy'}})).ok)
  await ask(alice.getUserId().replace(/^@[^:]*/, `@${stranger}`))
  await jump.getByRole('link', {name: /^Open @stranger/}).waitFor()
  await keyboard.down('Enter')
  const join = page.getByRole('region', {name: 'Join'})
  const write = join.getByRole('button', {name: 'Send a message'})
  await until('the focus on what would start a chat', () => hasFocus(write))
  for (let i = 0; i < 3; i++) await keyboard.down('Enter')
  await keyboard.up('Enter')
  await write.waitFor()
  assert.equal(await join.getByRole('alert').count(), 0)
  await keyboard.press('Escape')
  await isIn('Anchor')
  step('holding Enter goes to a person, and doesn’t start a chat with them')

  const selected = () => page.evaluate(() => document.activeElement.matches('.message') && document.activeElement.querySelector('.text').textContent)
  /** Null if nobody could see which one it is, though it may have the focus. */
  const outline = () => page.evaluate(() => {
    const bubble = document.activeElement.querySelector(':scope > .bubble')
    const {outlineStyle, outlineWidth, outlineColor} = bubble ? getComputedStyle(bubble) : {}
    return outlineStyle === 'solid' && parseFloat(outlineWidth) >= 2 ? outlineColor : null
  })
  /** After a click into the text box, browsers show the focus less often than after typing. */
  const isShownAfterClick = async (keys, where = box) => {
    await where.click()
    await keyboard.press(keys)
    assert.ok(await selected(), `${keys} selects a message`)
    assert.ok(await outline(), `one has to see which message ${keys} selects`)
    await keyboard.press('Escape')
  }
  await isShownAfterClick('ArrowUp')
  await isShownAfterClick('Shift+F6')
  await keyboard.press('ArrowUp')
  assert.equal(await selected(), 'Hello Bob')
  const colors = []
  for (const colorScheme of ['dark', 'light']) {
    await page.emulateMedia({colorScheme})
    colors.push(await outline())
    await shot(`selected-${colorScheme}`, page)
  }
  assert.ok(colors.every(Boolean) && colors[0] !== colors[1], `one has to see which it is, on both themes: ${colors}`)
  await keyboard.press('ArrowUp')
  assert.match(await selected(), /welcome/)
  await keyboard.press('ArrowDown')
  await keyboard.press('ArrowDown')
  await isIn('Anchor')
  await keyboard.press('ArrowUp')
  await keyboard.press('e')
  await says('Hello Bob')
  await isIn('Anchor')
  await keyboard.press('Escape')
  await says('')
  step('the arrow up selects the last message, one sees which, and E edits it')

  if (browserName === 'chromium') {
    // Without `wakeTextBox`, Chromium loses a letter now and then, so it takes many to notice.
    const letters = 'abcdefghij'.repeat(4)
    for (const letter of letters) {
      await keyboard.press(`${mod}+k`)
      await jump.waitFor()
      await keyboard.press(`${mod}+k`)
      await keyboard.type(letter)
      await jump.waitFor({state: 'detached'})
    }
    await says(letters)
    await box.fill('')
  }
  await keyboard.type('half a thought')
  await ask('mute')
  await inJump(/^Turn notifications off/).waitFor()
  await keyboard.press('Enter')
  await keyboard.press('Enter') // twice by accident
  await page.locator('.rooms li', {hasText: 'Anchor'}).getByLabel('Notifications off').waitFor()
  await isIn('Anchor')
  assert.equal(await box.inputValue(), 'half a thought', 'the second Enter sent nothing')
  await box.fill('')
  await keyboard.press('Shift+F6')
  await ask('e')
  await inJump(/^Edit/).first().waitFor()
  await shot('jump-actions', page)
  // Beside the name there can be how much is unread.
  const marked = () => jump.locator('.jump-results').evaluate(results => [...results.querySelectorAll('a, button')].filter(each => getComputedStyle(each).backgroundColor === getComputedStyle(document.querySelector('.message.mine .bubble')).backgroundColor).map(each => each.querySelector('.room-name').textContent))
  assert.deepEqual(await marked(), ['Canoe'], 'only what Enter takes is marked')
  await keyboard.press(`${mod}+a`)
  await keyboard.type('reply')
  await inJump(/^Reply/).first().waitFor()
  await keyboard.press('Enter')
  await keyboard.press('Enter') // twice by accident
  await main.locator('.composer .mode', {hasText: 'Replying to'}).waitFor()
  await isIn('Anchor')
  await keyboard.press('Escape')
  await page.locator('.composer .mode').waitFor({state: 'detached'})
  step('after ⌘K one writes on where one was, also when Enter was pressed twice')

  await keyboard.type('so nice')
  for (let i = 0; i < 4; i++) await keyboard.press('Shift+ArrowLeft')
  await keyboard.press(`${mod}+b`)
  await says('so **nice**')
  await keyboard.press(`${mod}+b`)
  await says('so nice')
  await keyboard.press(`${mod}+b`)
  await keyboard.press(`${mod}+z`)
  if (canUndo) await says('so nice')
  await box.fill('')
  const options = page.getByRole('option')
  await keyboard.type('We did it :tada')
  await options.first().filter({hasText: '🎉 :tada:'}).waitFor()
  await shot('emoji-offered', page)
  await keyboard.press('Enter')
  await says('We did it 🎉')
  await options.first().waitFor({state: 'detached'})
  await box.fill('')
  await keyboard.type('yes :tada:')
  await says('yes 🎉')
  await keyboard.press(`${mod}+z`)
  if (canUndo) {
    await says('yes :tada:')
    await keyboard.type('!')
    await says('yes :tada:!')
    await keyboard.press('Backspace')
    await says('yes :tada:')
    assert.equal(await options.count(), 0)
  }
  await box.fill('')
  await keyboard.type(':tada: :fire: ok :tada:') // as fast as it goes
  await says('🎉 🔥 ok 🎉')
  await box.fill('')
  assert.deepEqual(sentIn(anchor), ['Hello Bob'], 'and nothing was sent by any of that')
  step('keys make words bold, names become emoji, and undo takes either back for good')

  await keyboard.press('Shift+F6')
  await until('the last message to have the focus', async () => await selected() === 'Hello Bob')
  await keyboard.press('ArrowUp')
  await until('the one before', async () => /welcome/.test(await selected()))
  await shot('message', page)
  const name = await page.evaluate(() => document.activeElement.getAttribute('aria-labelledby').split(' ')
    .map(id => document.getElementById(id)).map(part => part.getAttribute('aria-label') ?? part.textContent).join(': '))
  assert.match(name, /^bob.*: .*welcome/, 'a screen reader has to say which one, and by whom')
  await keyboard.press('r')
  const picker = page.getByRole('dialog', {name: 'React'})
  await picker.getByLabel('Search emoji').waitFor()
  await keyboard.type('rocket')
  await picker.getByRole('button', {name: 'rocket', exact: true}).waitFor()
  await keyboard.press('Enter')
  await main.getByRole('button', {name: '🚀 1'}).waitFor()
  await until('the message to have the focus again', async () => /welcome/.test(await selected()))
  assert.equal(await page.getByRole('dialog').count(), 0, 'the Enter that picked it must not open the menu')
  const menu = page.getByRole('dialog', {name: 'Message options'})
  for (let i = 0; i < 4; i++) await keyboard.down('Enter') // held a moment too long
  await menu.waitFor()
  await keyboard.down('Enter')
  await keyboard.up('Enter')
  assert.equal(await main.locator('.reactions button').count(), 1, 'holding Enter must not press what’s in the menu')
  await shot('menu', page)
  await keyboard.press('Escape')
  await until('the focus to be back', async () => /welcome/.test(await selected()))
  await keyboard.press('t')
  const thread = page.getByRole('region', {name: 'Thread'})
  const threadBox = textBoxOf(thread)
  await isIn('Anchor', threadBox)
  await keyboard.type('in here')
  await keyboard.press('Enter')
  await thread.locator('.message[data-status=sent]', {hasText: 'in here'}).waitFor()
  await isShownAfterClick('ArrowUp', threadBox)
  await isShownAfterClick('Shift+F6', threadBox)
  await keyboard.press('ArrowUp')
  await keyboard.press('e')
  await says('in here', threadBox)
  assert.equal(await box.inputValue(), '')
  await keyboard.press('Escape')
  await keyboard.press(`${mod}+Period`)
  await thread.waitFor({state: 'detached'})
  await isIn('Anchor')
  step('a message is reached by keys, and letters react to it, open its menu and its thread, and lead back')

  const message = main.locator('.message', {hasText: 'welcome to Anchor'})
  await message.locator('.bubble').hover()
  await message.getByRole('button', {name: 'Message options'}).click()
  await menu.waitFor()
  await menu.locator('.menu-about').click() // which leaves the focus on no button
  await keyboard.press('q')
  await menu.waitFor({state: 'detached'})
  await main.locator('.composer .mode', {hasText: 'Replying to'}).waitFor()
  await isIn('Anchor')
  await keyboard.type('right here')
  assert.equal(await box.inputValue(), 'right here', 'the letter isn’t written, and the next ones are')
  await box.fill('')
  await keyboard.press('Escape')
  await keyboard.press(`${mod}+f`)
  const search = page.getByRole('region', {name: 'Search', exact: true})
  await until('the focus in the search', () => hasFocus(search.getByLabel('Search in this conversation')))
  await keyboard.press('Escape')
  await search.waitFor({state: 'detached'})
  await isIn('Anchor')
  await keyboard.press(`${mod}+Comma`)
  await page.getByRole('region', {name: 'Settings', exact: true}).getByRole('heading', {name: 'Keyboard shortcuts'}).waitFor()
  await keyboard.press('Escape')
  await isIn('Anchor')
  await keyboard.press(`${mod}+Slash`)
  await page.getByRole('dialog', {name: 'Keyboard shortcuts'}).getByText('Go to a conversation, person or message').waitFor()
  await shot('list', page)
  await keyboard.press('Escape')
  await isIn('Anchor')
  step('one writes on after a key in a menu that a mouse opened, the search, the settings and the list of all keys')

  await page.evaluate(() => { location.hash = '#/screen/extensions' })
  const mine = page.getByRole('region', {name: texts.yourExtensions})
  await mine.getByRole('button', {name: texts.addAnExtension}).click()
  await mine.getByRole('textbox', {name: texts.code}).fill(OWN)
  await press(mine.getByRole('button', {name: texts.next}))
  await press(mine.getByRole('button', {name: texts.add, exact: true}))
  await mine.getByRole('status').getByText(texts.states.on, {exact: true}).waitFor()
  await keyboard.press(`${mod}+1`)
  await isIn('Anchor')
  await inConversation(page, 'Hello Bob').waitFor()
  await isShownAfterClick(`${mod}+ArrowUp`)
  step('with keys of one’s own, ⌘ or Ctrl with the arrow up selects a message, and one sees which')

  await keyboard.type('see you')
  for (let i = 0; i < 3; i++) await keyboard.press('ArrowLeft')
  await keyboard.press(`${mod}+Shift+e`)
  const field = page.getByRole('navigation').getByRole('searchbox')
  await field.click()
  await keyboard.type('bo')
  await page.evaluate(() => { document.body.dataset.go = '' })
  await says('see soon you')
  await keyboard.type('at')
  assert.equal(await field.inputValue(), 'boat', 'writing goes on where it was')
  assert.equal(await box.evaluate(element => element.selectionStart), 'see soon '.length, 'and so will it there')
  await field.fill('')
  await box.fill('')
  step('words that an extension writes late don’t take the focus from where somebody writes')

  await box.click()
  await ask('weather')
  await inJump(/^Weather/).waitFor()
  await keyboard.press('Enter')
  await isIn('Anchor')
  await keyboard.insertText('hm') // as pasting and dictation do, without a key
  await page.evaluate(() => { document.body.dataset.sunny = '' })
  await until('it to be done', () => page.evaluate(() => 'done' in document.body.dataset))
  const weather = page.getByRole('dialog', {name: 'Sunny'})
  assert.equal(await weather.count(), 0)
  const offer = page.getByRole('status').locator('.missed', {hasText: '“Sunny” is ready.'})
  await offer.waitFor()
  const long = 'a long message '.repeat(20)
  await keyboard.insertText(long)
  assert.equal(await box.inputValue(), `hm${long}`, 'the line leaves the focus where it is')
  await page.setViewportSize({width: 390, height: 780})
  await shot('offered-late-phone', page)
  const [line, written] = await Promise.all([offer.boundingBox(), box.boundingBox()])
  assert.ok(line.y + line.height < written.y, 'nor does it cover what they write')
  await page.setViewportSize({width: 1280, height: 800})
  await offer.getByRole('button', {name: 'Show'}).click()
  await weather.waitFor()
  await offer.waitFor({state: 'detached'})
  await keyboard.press('Escape')
  await weather.waitFor({state: 'detached'})
  await keyboard.type('!')
  assert.equal(await box.inputValue(), `hm${long}!`, 'and they go on writing after that')
  step('what someone picked in ⌘K can open something a moment later, but not over what they write by then')
  await page.context().close()
}
