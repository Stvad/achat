// A person's own extension: added on one device, asked about once on the other, and off on both at once.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {encryption, openRoom, PASSWORD, until} from './fixture.mjs'

const CODE = readFileSync('extensions/github-issues.js', 'utf8')

/** Another device of the same person. */
const openTablet = async ({context, app, gate, alice, unlock}) => {
  const page = await (await context.browser().newContext({viewport: {width: 390, height: 844}})).newPage()
  await page.goto(app)
  await page.getByLabel('Server').fill(gate.url)
  await page.getByRole('button', {name: 'Continue'}).click()
  await page.getByLabel('Username').fill(alice.getUserId().slice(1).split(':')[0])
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', {name: 'Sign in'}).click()
  await unlock(page)
  return page
}

export const run = async ({context, page, app, gate, alice, bob, signIn, unlock, step, shot}) => {
  const {room_id: roomId} = await bob.createRoom({name: 'Workshop', invite: [alice.getUserId()], initial_state: [encryption]})
  await alice.joinRoom(roomId)
  await bob.sendTextMessage(roomId, 'fixed in #12')
  await page.goto(app)
  await signIn()
  await unlock()
  const linksOn = on => on.locator('.message', {hasText: 'fixed in'}).getByRole('link').count()
  /** From "Your extensions", which lies over the list. */
  const openWorkshop = async on => {
    await mine(on).getByRole('link', {name: 'Back to rooms'}).click()
    await openRoom(on, /Workshop/)
  }
  const mine = on => on.getByRole('region', {name: 'Your extensions'})

  await page.goto(`${app}/#/screen/settings`)
  await page.getByRole('region', {name: 'Extensions'}).getByRole('link', {name: 'Add one'}).click()
  await mine(page).getByRole('button', {name: 'Add an extension'}).click()
  await mine(page).getByLabel('Its code').fill(CODE)
  await page.reload()
  assert.equal(await mine(page).getByLabel('Its code').inputValue(), CODE, 'what was pasted is still there')
  await mine(page).getByRole('button', {name: 'Next'}).click()
  assert.equal(await mine(page).locator('pre').innerText(), CODE)
  await shot('agreeing')
  await mine(page).getByRole('button', {name: 'Turn on'}).click()
  await mine(page).getByRole('status').getByText('On.', {exact: true}).waitFor()
  await shot('on')
  await page.goto(app)
  await openRoom(page, /Workshop/)
  await until('the link', async () => await linksOn(page) === 1)
  step('one is added after seeing its code, and works at once')

  const tablet = await openTablet({context, app, gate, alice, unlock})
  const notice = tablet.getByRole('link', {name: 'You have extensions on another device'})
  await notice.waitFor()
  await openRoom(tablet, /Workshop/)
  await tablet.locator('.message', {hasText: 'fixed in'}).waitFor()
  assert.equal(await linksOn(tablet), 0)
  await tablet.goto(`${app}/#/screen/extensions`)
  await mine(tablet).locator('pre').waitFor()
  assert.equal(await mine(tablet).locator('pre').innerText(), CODE)
  await shot('asked', tablet)
  await mine(tablet).getByRole('button', {name: 'Use them here too'}).click()
  await mine(tablet).getByRole('status').getByText('On.', {exact: true}).waitFor()
  await openWorkshop(tablet)
  await until('the link on the other device', async () => await linksOn(tablet) === 1)
  step('another device asks once, shows the code, and then has it too')

  await page.goto(`${app}/#/screen/extensions`)
  await mine(page).getByRole('button', {name: 'Turn off'}).click()
  await mine(page).getByRole('status').getByText('Off.', {exact: true}).waitFor()
  await until('it to stop on the other device', async () => await linksOn(tablet) === 0)
  step('switched off on one, it stops on the other at once')
  await mine(page).getByRole('button', {name: 'Turn on'}).click()
  await until('it to be back on the other device', async () => await linksOn(tablet) === 1)
  const where = page.getByRole('dialog', {name: 'Where should it count?'})
  await mine(page).getByRole('button', {name: 'Change where'}).click()
  await shot('where')
  await where.getByRole('button', {name: /Secret plans/}).click()
  await mine(page).getByText('Only in Secret plans').waitFor()
  await until('it to leave this conversation on the other device', async () => await linksOn(tablet) === 0)
  await mine(page).getByRole('button', {name: 'Change where'}).click()
  await where.getByRole('button', {name: 'In all of achat'}).click()
  await until('it to be everywhere again', async () => await linksOn(tablet) === 1)
  step('it can be limited to one conversation, which the other device follows')
  await page.goto(`${app}/?safe#/screen/extensions`)
  await mine(page).getByRole('status').getByText('started without extensions').waitFor()
  await openWorkshop(page)
  await page.locator('.message', {hasText: 'fixed in'}).waitFor()
  assert.equal(await linksOn(page), 0)
  step('and ?safe starts without it')
  await tablet.context().close()
}
