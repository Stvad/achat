// Your own name and picture, and what someone else then sees.
import assert from 'node:assert/strict'
import {openSettings, until} from './fixture.mjs'

export const run = async ({page, app, alice, bob, signIn, step, shot}) => {
  const aliceId = alice.getUserId()
  const asBobSees = () => bob.getProfileInfo(aliceId)
  await page.goto(app)
  await signIn()
  const you = (await openSettings(page)).getByRole('region', {name: 'You'})
  const pick = you.getByLabel('Add a picture')
  await pick.setInputFiles({name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('no picture')})
  await you.getByRole('alert').getByText('isn’t a picture').waitFor()
  assert.equal((await asBobSees()).avatar_url, undefined)
  await pick.setInputFiles('public/icon-192.png')
  await until('the picture', () => you.locator('img').evaluate(image => image.naturalWidth === 192).catch(() => false))
  assert.match((await asBobSees()).avatar_url, /^mxc:/)
  await shot('picture')
  step('someone can have a picture, which others see')

  await you.getByLabel('Your name').fill('Alice the Great')
  await page.reload()
  await you.getByRole('button', {name: 'Save'}).waitFor()
  assert.equal(await you.getByLabel('Your name').inputValue(), 'Alice the Great')
  await shot('name')
  await you.getByRole('button', {name: 'Save'}).click()
  await you.getByRole('button', {name: 'Save'}).waitFor({state: 'detached'})
  assert.equal((await asBobSees()).displayname, 'Alice the Great')
  step('a name that wasn’t saved is still there after closing achat, and others see it once it is')

  page.once('dialog', dialog => dialog.accept())
  await you.getByRole('button', {name: 'Remove'}).click()
  await you.getByLabel('Add a picture').waitFor({state: 'attached'})
  assert.ok(!(await asBobSees()).avatar_url)
  step('the picture can be taken away')
}
