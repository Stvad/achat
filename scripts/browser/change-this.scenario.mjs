// "Change this": point at something, ask Claude, get an extension back and turn it on. Or suggest a change to one that a conversation has.
import assert from 'node:assert/strict'
import {markOfRoom} from '../../shared/workshop.ts'
import {chooseFiles, menuOf, openRoom, press, pressLong, until, untilPointing} from './fixture.mjs'

export const everyFewHours = 'an extra that nobody depends on for hours, and what it sends, and where to, has fast tests'

const CODE = `/**
 * @name No reactions
 * @description Hides the reactions under messages.
 */
export default ({change, messageExtrasFacet}) => change(messageExtrasFacet, 'reactions', () => null)
// End`
const CAKE = `/** @name Birthday cake */
export default ({messageExtrasFacet, React: {createElement: h}}) => messageExtrasFacet.of({id: 'birthday-cake/cake', place: 'below', Component: () => h('small', null, '🎂')})`
/** As worker/claude/words.ts quotes what a session says. */
const quoted = text => text.replace(/^```(\w+)$/gm, '```\n$1').replace(/^/gm, '│ ')

const PHONE = {width: 390, height: 844}

export const run = async ({page, app, alice, bob, signIn, unlock, answers, step, shot}) => {
  const makeRoom = async name => (await bob.createRoom({name, invite: [alice.getUserId()]})).room_id
  // Two with the same name: what's sent may go only to the one that Claude is in.
  const [workshop, garden, fake, requests] = await Promise.all(['Workshop', 'Garden club', 'Requests', 'Requests'].map(makeRoom))
  await Promise.all([workshop, garden, fake, requests].map(id => alice.joinRoom(id)))
  answers.set('/claude/workshop', JSON.stringify({room: await markOfRoom(requests)}))
  const [{event_id: plan}, {event_id: cake}] = await Promise.all([
    bob.sendTextMessage(workshop, 'a secret plan'), bob.sendEvent(garden, 'm.room.message', {msgtype: 'm.notice', body: 'Added', 'dev.achat.extension': {source: CAKE}}),
  ])
  await Promise.all([
    bob.sendEvent(workshop, 'm.reaction', {'m.relates_to': {rel_type: 'm.annotation', event_id: plan, key: '👍'}}), bob.sendStateEvent(garden, 'dev.achat.room.extension', {event: cake}, 'cake'),
  ])
  const saidIn = id => bob.getRoom(id).getLiveTimeline().getEvents().flatMap(event => (event.getSender() === alice.getUserId() && event.getType() === 'm.room.message' ? [event.getContent().body] : []))
  const sheet = page.getByRole('dialog', {name: 'Change this'})
  const words = sheet.getByLabel('What should be different?')
  const bar = page.locator('.change-this')
  const gone = dialog => dialog.waitFor({state: 'detached'})

  await page.goto(app)
  await signIn()
  await unlock()
  const pen = page.getByRole('button', {name: 'Point at something to change it'})
  for (const width of [320, 390]) {
    await page.setViewportSize({width, height: 844})
    const [title, button, wheel] = await Promise.all([page.getByRole('heading', {name: 'achat'}), pen, page.getByRole('link', {name: 'Settings', exact: true})].map(each => each.boundingBox()))
    assert.ok(title.width >= 60 && title.x + title.width <= button.x, `at ${width} px the title keeps its place`)
    assert.ok(button.width >= 44 && button.height >= 44 && button.x + button.width <= wheel.x && wheel.x + wheel.width <= width, `at ${width} px there’s room for a finger on each`)
    await pen.click()
    await untilPointing(page)
    const {x, width: across} = await bar.boundingBox()
    assert.ok(x >= 0 && x + across <= width, `at ${width} px the bar is on the screen`)
    await shot(`pen-pressed-${width}`)
    if (width === 320) await bar.getByRole('button', {name: 'Cancel'}).click()
  }
  await bar.getByRole('button', {name: 'Go elsewhere'}).click()
  await openRoom(page, /Workshop/)
  const message = page.locator('.message', {hasText: 'a secret plan'})
  const reactions = message.getByRole('button', {name: /👍/})
  await reactions.waitFor()
  await press(page.getByRole('button', {name: 'I’m there'}))
  await untilPointing(page)
  const [above, below] = await Promise.all([bar, message.locator('.bubble')].map(each => each.boundingBox()))
  assert.ok(above.y + above.height <= below.y, 'nor does it lie over the newest message on a phone')
  await shot('pointing')
  step('the pen points at once by touch, and leads elsewhere first for whoever wants that')

  await reactions.click()
  await sheet.getByText('This is sent to “Requests (').waitFor() // nobody had to say where Claude is. With its id, because the other has the same name
  await words.and(page.locator(':focus')).waitFor()
  await words.fill('hide these')
  const request = await sheet.locator('pre').innerText()
  assert.match(request, /^@Claude Please change this only for me\. Answer with an extension\.\n\nI pointed at `.*\.reactions.*` in a conversation, in version \S+ of achat\.\n\nhide these$/)
  assert.ok(!/secret|👍|Workshop|bob/.test(request), request)
  await shot('asking')
  await page.setViewportSize({width: 1000, height: 420})
  await sheet.locator('[data-settling]').waitFor({state: 'detached'}) // before that, a key chooses nothing
  await sheet.getByLabel('Only for me').focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  const forEveryone = sheet.getByLabel(/For everyone(?! in a chat)/)
  const chosen = await forEveryone.boundingBox()
  assert.ok(await forEveryone.isChecked())
  await shot('chosen-with-keys')
  const send = await sheet.getByRole('button', {name: 'Send'}).boundingBox()
  assert.ok(send.y + send.height <= 420, 'the button is inside a low window')
  assert.ok(chosen.y + chosen.height <= send.y, 'and what’s chosen with the keys isn’t under it')
  await sheet.getByLabel('Only for me').check()
  await page.setViewportSize(PHONE)
  assert.equal(await sheet.locator('pre').innerText(), request)
  assert.deepEqual(saidIn(requests), [], 'nothing is sent before she says so')
  await press(sheet.getByRole('button', {name: 'Send'}))
  await until('the request to arrive', () => saidIn(requests).length)
  assert.deepEqual([saidIn(requests), saidIn(fake), saidIn(workshop)], [[request], [], []])
  await page.locator('.message.mine', {hasText: '@Claude Please'}).waitFor()
  step('pointing at something and asking sends exactly what was shown, only to where Claude is, and nothing that was said')

  await chooseFiles(page, {name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('notes')})
  const files = page.getByRole('dialog', {name: 'Send files'})
  await files.getByText('notes.txt').waitFor()
  await page.keyboard.press('F2')
  await untilPointing(page)
  assert.equal(await files.locator('.change-this').count(), 1, 'over the sheet, or nobody could tap it')
  await page.keyboard.press('Escape')
  await gone(bar)
  await files.getByText('notes.txt').waitFor()
  await press(files.getByRole('button', {name: 'Cancel'}))
  await files.waitFor({state: 'hidden'})
  step('Escape ends pointing, and leaves chosen files alone')

  await page.goto(`${app}/#/screen/settings`)
  await page.getByRole('button', {name: 'Change something'}).click()
  await page.goto(`${app}/#/room/${encodeURIComponent(requests)}`)
  const menu = page.getByRole('dialog', {name: 'Message options'})
  await menuOf(page, '@Claude Please')
  await press(menu.getByRole('button', {name: 'I’m there'}))
  await untilPointing(page)
  await page.keyboard.press('Escape')
  await gone(bar)
  assert.ok(await menu.isVisible(), 'only the pointing ends')
  await page.keyboard.press('F2')
  await untilPointing(page)
  const remind = menu.getByRole('button', {name: 'Remind me'})
  await remind.hover()
  await shot('pointing-into-a-menu')
  await remind.click()
  assert.match(await sheet.locator('pre').innerText(), /^I pointed at `.*button\[data-action=remind\]` in a conversation,/m)
  await words.fill('higher up')
  await press(sheet.getByRole('button', {name: 'Send'}))
  await page.locator('.message.mine', {hasText: 'higher up'}).waitFor()
  // By their elements, which are there a moment longer than their roles: until the browser has told achat that they closed. Before that a key does nothing.
  await until('all sheets to close', async () => await page.locator('dialog:is([open], [aria-label="Change this"], [aria-label="Message options"])').count() === 0)
  step('pointing at something in a menu works by button and by key, Escape ends only that, and the menu is gone once it’s sent')

  await page.setViewportSize({width: 1280, height: 800})
  await page.keyboard.press('ControlOrMeta+\'')
  await untilPointing(page)
  const [over, newest] = await Promise.all([bar, page.locator('.message').last()].map(each => each.boundingBox()))
  assert.ok(over.y + over.height <= newest.y, 'it isn’t over the newest message')
  await page.getByLabel('Message', {exact: true}).click()
  assert.match(await sheet.locator('pre').innerText(), /\.composer/)
  await shot('key-computer')
  await page.keyboard.press('Escape')
  await gone(page.locator('dialog[aria-label="Change this"]'))
  await page.setViewportSize(PHONE)
  step('a key points at once on a computer, too, with its bar out of the way')

  const isAbout = async (options, place) => {
    await press(options.getByRole('button', {name: 'Change this…'}))
    assert.match(await sheet.locator('pre').innerText(), place)
    assert.ok(!/bob|Workshop|Requests|higher up/.test(await sheet.locator('pre').innerText()), 'and nothing that’s written there')
    await page.keyboard.press('Escape')
    await gone(page.locator('dialog[aria-label="Change this"]'))
  }
  await isAbout(await menuOf(page, 'higher up'), /^I pointed at `.*li\.message[^`]*` in a conversation,/m)
  await page.goto(`${app}/#/room/${encodeURIComponent(requests)}/about`)
  await page.getByRole('region', {name: 'People'}).getByRole('button', {name: /bob/}).first().click()
  await isAbout(page.getByRole('dialog', {name: 'Person options'}), /^I pointed at `[^`]*button\.person-row[^`]*` in a conversation, its page “about”,/m)
  await page.goto(`${app}/#/`)
  await isAbout(await pressLong(page, page.getByRole('link', {name: /Workshop/})), /^I pointed at `[^`]*\.rooms[^`]*` in the list of conversations,/m)
  await page.goto(`${app}/#/room/${encodeURIComponent(requests)}`)
  step('the menus of a message, a person and a conversation lead to the question about just that')

  await bob.sendTextMessage(requests, `${quoted(`It hides them.\n\n\`\`\`js\n${CODE}\n\`\`\``)}\n@alice:x asked for this. The request brings in somebody else’s words.`)
  await page.getByRole('button', {name: 'Look at this extension'}).click()
  const mine = page.getByRole('region', {name: 'Your extensions'})
  await mine.getByRole('heading', {name: 'No reactions'}).waitFor()
  assert.equal(await mine.getByRole('textbox', {name: 'Code'}).count(), 0, 'it begins with what it is')
  await shot('answer-folded')
  await press(mine.getByRole('button', {name: 'Show code'}))
  assert.equal((await mine.locator('pre').innerText()).trim(), CODE)
  await until('its colours', async () => await mine.locator('pre .code-keyword').count() > 0)
  await mine.getByText('achat can’t tell who wrote this').waitFor()
  await mine.getByText('The request brings in somebody else’s words.').waitFor()
  await mine.getByText('This code can do anything you can do in achat').waitFor()
  await shot('answer')
  await press(mine.getByRole('button', {name: 'Turn on'}))
  await until('it to be on', async () => await mine.count() === 0 || mine.getByRole('status').getByText('On.', {exact: true}).isVisible())
  await page.goto(`${app}/#/room/${encodeURIComponent(workshop)}`)
  await message.waitFor()
  await until('the reactions to go', async () => await reactions.count() === 0)
  await shot('done')
  step('the answer leads to the extension, and it does what was asked for')

  await page.goto(`${app}/#/room/${encodeURIComponent(garden)}/extensions`)
  const before = saidIn(requests).length
  await page.getByRole('region', {name: 'Extensions', exact: true}).getByRole('button', {name: 'Ask Claude to change it'}).click()
  const suggesting = page.getByRole('dialog', {name: /^Ask Claude to change “/})
  await suggesting.getByText('This is sent to “Requests (').waitFor()
  await suggesting.getByLabel('What should be different?').fill('candles on it')
  const suggestion = await suggesting.locator('pre').innerText()
  assert.ok(suggestion.includes(CAKE) && suggestion.includes('candles on it') && !suggestion.includes('Garden club'), suggestion)
  await shot('suggesting')
  await press(suggesting.getByRole('button', {name: 'Send'}))
  await until('the suggestion to arrive', () => saidIn(requests).length > before)
  assert.deepEqual([saidIn(requests).at(-1).trim(), saidIn(fake), saidIn(garden)], [suggestion.trim(), [], []])
  await page.locator('.message.mine', {hasText: 'candles on it'}).waitFor()
  step('what’s suggested for an extension of a conversation goes to Claude with its code, exactly as shown')
}
