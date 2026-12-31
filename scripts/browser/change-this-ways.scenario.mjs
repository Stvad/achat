// The ways to "Change this" beside Settings: the menus, a key and a pen. And what it says to people whom Claude doesn't listen to.
import assert from 'node:assert/strict'
import {markOfRoom} from '../../shared/workshop.ts'
import {menuOf, openRoom, pressLong, shotInBothColours, until, untilPointing} from './fixture.mjs'

export const everyFewHours = 'an extra that nobody depends on for hours'

const SIZES = [['phone', {width: 390, height: 844}], ['computer', {width: 1280, height: 800}]]

export const run = async ({page, app, alice, bob, signIn, unlock, answers, step, shot}) => {
  const [{room_id: friends}, {room_id: fake}, {room_id: real}] = await Promise.all([
    bob.createRoom({name: 'Lake house', invite: [alice.getUserId()]}), bob.createRoom({name: 'Requests', invite: [alice.getUserId()]}), bob.createRoom({name: 'Requests'}),
  ])
  await Promise.all([friends, fake].map(id => alice.joinRoom(id)))
  await bob.sendTextMessage(friends, 'a secret plan')
  answers.set('/claude/workshop', JSON.stringify({room: await markOfRoom(real)}))
  const sheet = page.getByRole('dialog', {name: 'Change this'})
  const request = () => sheet.locator('pre').innerText()
  const gone = dialog => dialog.waitFor({state: 'detached'})
  /** By its element, which is there a moment longer than its role: until the browser has told achat that it closed. */
  const close = async () => {
    await page.keyboard.press('Escape')
    await gone(page.locator('dialog[aria-label="Change this"]'))
  }
  const inBothSizes = async name => {
    for (const [size, viewport] of SIZES) {
      await page.setViewportSize(viewport)
      await shotInBothColours(page, shot, `${name}-${size}`)
    }
    await page.setViewportSize(SIZES[0][1])
  }

  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Lake house/)
  await page.getByText('a secret plan').last().waitFor()
  await page.keyboard.press('F2')
  await sheet.getByText('Claude changes achat only for its owner').waitFor()
  assert.equal(await sheet.getByRole('button').count(), 0, 'no list of conversations')
  await inBothSizes('not-in-it')
  await close()
  await menuOf(page, 'a secret plan')
  const menu = page.getByRole('dialog', {name: 'Message options'})
  await menu.getByRole('button', {name: 'Reply', exact: true}).waitFor()
  assert.equal(await menu.getByRole('button', {name: 'Change this…'}).count(), 0)
  assert.equal(await page.locator('.change-this-pen').count(), 0)
  await page.keyboard.press('Escape')
  await gone(menu)
  step('a conversation that only has the same name isn’t taken for the one with Claude')

  await bob.invite(real, alice.getUserId())
  await alice.joinRoom(real)
  await until('achat to know that she’s in it', async () => {
    await menuOf(page, 'a secret plan')
    const isThere = await menu.getByRole('button', {name: 'Change this…'}).count() > 0
    if (!isThere) {
      await page.keyboard.press('Escape')
      await gone(menu)
    }
    return isThere
  })
  await inBothSizes('message-menu')
  await menu.getByRole('button', {name: 'Change this…'}).click()
  await gone(menu)
  assert.match(await request(), /^I pointed at `.*li\.message[^`]*` in a conversation,/m)
  assert.ok(!/secret|Lake|bob/.test(await request()), await request())
  await sheet.getByLabel('What should be different?').and(page.locator(':focus')).waitFor()
  await sheet.getByText('This is sent to “Requests (').waitFor() // with its id, because the other has the same name
  await inBothSizes('asking')
  await close()
  step('a message’s menu leads to the question, about that message, once she’s in there')

  await page.goto(`${app}/#/room/${encodeURIComponent(friends)}/about`)
  await page.getByRole('region', {name: 'People'}).getByRole('button', {name: /bob/}).first().click()
  const person = page.getByRole('dialog', {name: 'Person options'})
  await person.getByRole('button', {name: 'Change this…'}).waitFor()
  await inBothSizes('person-menu')
  await person.getByRole('button', {name: 'Change this…'}).click()
  assert.match(await request(), /^I pointed at `[^`]*button\.person-row[^`]*` in a conversation, its page “about”,/m)
  assert.ok(!/bob/.test(await request()), await request())
  await close()
  await page.goto(`${app}/#/`)
  await pressLong(page, page.getByRole('link', {name: /Lake house/}))
  const room = page.getByRole('dialog', {name: 'Room options'})
  await room.getByRole('button', {name: 'Change this…'}).waitFor()
  await inBothSizes('conversation-menu')
  await room.getByRole('button', {name: 'Change this…'}).click()
  assert.match(await request(), /^I pointed at `[^`]*\.rooms[^`]*` in the list of conversations,/m)
  assert.ok(!/Lake|bob/.test(await request()), await request())
  await close()
  step('so do those of a person and of a conversation')

  const pen = page.getByRole('button', {name: 'Point at something to change it'})
  await inBothSizes('pen')
  for (const width of [320, 390]) {
    await page.setViewportSize({width, height: 844})
    const [title, button, wheel] = await Promise.all([page.getByRole('heading', {name: 'achat'}), pen, page.getByRole('link', {name: 'Settings', exact: true})].map(each => each.boundingBox()))
    assert.ok(title.width >= 60 && title.x + title.width <= button.x, `at ${width} px the title keeps its place`)
    assert.ok(button.width >= 44 && button.height >= 44 && button.x + button.width <= wheel.x && wheel.x + wheel.width <= width, `at ${width} px there’s room for a finger on each`)
    await pen.click()
    await untilPointing(page)
    const bar = await page.locator('.change-this').boundingBox()
    assert.ok(bar.x >= 0 && bar.x + bar.width <= width, `at ${width} px the bar is on the screen`)
    await shotInBothColours(page, shot, `pen-pressed-${width}`)
    await page.locator('.change-this').getByRole('button', {name: 'Cancel'}).click()
    await gone(page.locator('.change-this'))
  }
  await pen.click()
  await untilPointing(page)
  await page.getByRole('button', {name: 'Unread', exact: true}).click()
  assert.match(await request(), /^I pointed at `[^`]*button\.chip[^`]*` in the list of conversations,/m)
  await close()
  await pen.click()
  await page.locator('.change-this:not([data-settling])').getByRole('button', {name: 'Go elsewhere'}).click()
  await openRoom(page, /Lake house/)
  await page.locator('.message', {hasText: 'a secret plan'}).waitFor()
  await page.getByRole('button', {name: 'I’m there'}).click()
  await untilPointing(page)
  const newestMessage = page.locator('.message', {hasText: 'a secret plan'}).locator('.bubble')
  const [above, below] = await Promise.all([page.locator('.change-this').boundingBox(), newestMessage.boundingBox()])
  assert.ok(above.y + above.height <= below.y, 'nor does it lie over the newest message on a phone')
  await newestMessage.click()
  assert.match(await request(), /^I pointed at `[^`]*li\.message[^`]*` in a conversation,/m)
  await close()
  step('the pen points at once by touch, and leads elsewhere first for whoever wants that')

  await menuOf(page, 'a secret plan')
  await page.keyboard.press('F2')
  await untilPointing(page)
  assert.equal(await menu.locator('.change-this').count(), 1)
  const reply = menu.getByRole('button', {name: 'Reply', exact: true})
  await reply.hover()
  await inBothSizes('key-in-a-menu')
  await page.keyboard.press('Escape')
  await page.locator('.change-this').waitFor({state: 'detached'})
  assert.ok(await menu.isVisible(), 'only the pointing ends')
  await page.keyboard.press('F2')
  await untilPointing(page)
  await reply.click()
  assert.match(await request(), /button\[data-action=reply\]`/)
  await close()
  await page.keyboard.press('Escape')
  await gone(menu)
  await page.setViewportSize(SIZES[1][1])
  const box = page.getByRole('main').getByRole('textbox', {name: 'Message'})
  await page.keyboard.press('ControlOrMeta+\'')
  await untilPointing(page)
  const [bar, newest] = await Promise.all([page.locator('.change-this').boundingBox(), page.locator('.message').last().boundingBox()])
  assert.ok(bar.y + bar.height <= newest.y, 'it isn’t over the newest message')
  await box.hover()
  await shotInBothColours(page, shot, 'key-computer')
  await box.click()
  assert.match(await request(), /\.composer/)
  await close()
  await page.keyboard.press('ControlOrMeta+/')
  const listed = page.getByRole('dialog', {name: 'Keyboard shortcuts'}).locator('dl > div', {hasText: 'Point at something to change it'})
  await listed.scrollIntoViewIfNeeded()
  assert.equal(await listed.locator('kbd').count(), 2)
  await shotInBothColours(page, shot, 'listed-computer')
  step('a key points at once, also into a menu, and Escape ends only that')
}
