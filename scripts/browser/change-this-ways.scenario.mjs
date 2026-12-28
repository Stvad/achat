// The ways to "Change this" beside Settings: the menus and a key. And what it says to people whom Claude doesn't listen to.
import assert from 'node:assert/strict'
import {markOfRoom} from '../../shared/workshop.ts'
import {menuOf, openRoom, pressLong, shotInBothColours, until, untilPointing} from './fixture.mjs'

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

  await openRoom(page, /Lake house/)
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
  await page.keyboard.press('F2')
  await untilPointing(page)
  const [bar, newest] = await Promise.all([page.locator('.change-this').boundingBox(), page.locator('.message').last().boundingBox()])
  assert.ok(bar.y + bar.height <= newest.y, 'it isn’t over the newest message')
  await box.hover()
  await shotInBothColours(page, shot, 'key-computer')
  await box.click()
  assert.match(await request(), /\.composer/)
  await close()
  await page.keyboard.press('ControlOrMeta+/')
  await page.getByRole('dialog', {name: 'Keyboard shortcuts'}).getByText('Point at something to change it').scrollIntoViewIfNeeded()
  await shotInBothColours(page, shot, 'listed-computer')
  step('a key points at once, also into a menu, and Escape ends only that')
}
