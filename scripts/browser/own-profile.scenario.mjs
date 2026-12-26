// Your own name and picture, and what someone else then sees.
import assert from 'node:assert/strict'
import {openSettings, until} from './fixture.mjs'

export const run = async ({page, app, gate, alice, bob, signIn, step, shot}) => {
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
  await shot('name')
  await you.getByRole('button', {name: 'Save'}).click()
  await you.getByRole('button', {name: 'Save'}).waitFor({state: 'detached'})
  assert.equal((await asBobSees()).displayname, 'Alice the Great')
  step('someone can change their name, which others see')

  // The field stays as it is meanwhile, and a failure waits for someone who has left Settings.
  let answer
  gate.meddle = ({method, path}) => method === 'PUT' && /displayname/.test(path) ? new Promise(resolve => { answer = () => resolve({status: 403, json: {errcode: 'M_FORBIDDEN', error: 'Names are closed today'}}) }) : undefined
  await you.getByLabel('Your name').fill('Alice again')
  await you.getByLabel('Your name').press('Enter')
  await until('the change to be on its way', () => answer)
  await until('the field to wait', async () => !(await you.getByLabel('Your name').isEditable()))
  await page.getByRole('link', {name: /^Back/}).click()
  answer()
  gate.meddle = null
  await openSettings(page)
  await you.getByRole('alert').getByText('Names are closed today').waitFor()
  assert.equal(await you.getByLabel('Your name').inputValue(), 'Alice again')
  await you.getByRole('button', {name: 'Save'}).click()
  await you.getByRole('button', {name: 'Save'}).waitFor({state: 'detached'})
  assert.equal((await asBobSees()).displayname, 'Alice again')
  assert.equal(await you.getByRole('alert').count(), 0)
  await you.getByLabel('Your name').press('Enter')
  assert.equal(await you.getByRole('alert').count(), 0)
  step('what failed is told also after leaving Settings, and can be tried again')

  page.once('dialog', dialog => dialog.accept())
  await you.getByRole('button', {name: 'Remove'}).click()
  await you.getByLabel('Add a picture').waitFor({state: 'attached'})
  assert.ok(!(await asBobSees()).avatar_url)
  step('the picture can be taken away')
}
