// Being shared to from another app. A form stands in for the phone's share sheet, by what the manifest says.
import assert from 'node:assert/strict'
import {openRoom, until} from './fixture.mjs'
import {jpeg as fromParis} from '../../src/chat/photos.testing.ts'

const share = (page, texts, files = []) => page.evaluate(async ([texts, files]) => {
  await navigator.serviceWorker.ready
  const {share_target: {action, method, enctype, params}} = await (await fetch('/manifest.webmanifest')).json()
  const form = Object.assign(document.createElement('form'), {action, method, enctype})
  for (const [name, value] of Object.entries(texts)) form.append(Object.assign(document.createElement('input'), {name: params[name], value}))
  const data = new DataTransfer()
  for (const {name, type, base64} of files) data.items.add(new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], name, {type}))
  form.append(Object.assign(document.createElement('input'), {type: 'file', multiple: true, name: params.files[0].name, files: data.files}))
  document.body.append(form)
  setTimeout(() => form.submit()) // or the page may be gone before this has answered
}, [texts, files])

export const run = async ({page, app, browserName, bob, roomId, signIn, unlock, step, shot}) => {
  if (browserName !== 'chromium') return step('can’t be shared to, so there’s nothing to test')
  const screen = page.getByRole('region', {name: 'Send to'})
  const box = page.getByLabel('Message', {exact: true})
  const received = () => bob.getRoom(roomId).getLiveTimeline().getEvents().map(e => e.getContent())
  const isKept = () => page.evaluate(() => caches.has('achat-shared-v1'))

  await page.goto(app)
  await page.getByLabel('Server').waitFor()
  await share(page, {title: 'Lake house', text: 'https://maps.example/lake'})
  await page.waitForURL(/#\/screen\/share$/)
  await signIn()
  await screen.getByText('https://maps.example/lake').waitFor()
  await shot('send-to')
  await screen.getByRole('link', {name: 'Back to rooms'}).click()
  await page.getByText('Something you shared hasn’t been sent yet').waitFor()
  await unlock()
  await shot('waiting')
  step('something shared while signed out waits until it’s sent or discarded')

  await page.getByRole('button', {name: 'Choose a conversation'}).click()
  await screen.getByLabel('Find a conversation').fill('secret')
  await screen.getByRole('button', {name: /Secret plans/}).click()
  await until('the text to be in the box', async () => await box.inputValue() === 'Lake house\nhttps://maps.example/lake')
  await shot('text')
  await page.goBack()
  await openRoom(page, /Secret plans/)
  assert.equal(await box.inputValue(), 'Lake house\nhttps://maps.example/lake', 'going back must not lose it')
  assert.equal(await isKept(), false, 'nothing may stay behind')
  assert.ok(!received().some(({body}) => body?.includes('maps.example')), 'nothing may go out without asking')
  await page.getByRole('button', {name: 'Send'}).click()
  await until('Bob to get the link', () => received().some(({body}) => body === 'Lake house\nhttps://maps.example/lake'))
  step('a shared link goes to the conversation picked, once you press send')

  await box.fill('half a thought')
  await share(page, {title: 'paris', text: 'look where I am'}, [{name: 'paris.jpg', type: 'image/jpeg', base64: Buffer.from(fromParis).toString('base64')}])
  await screen.getByText('paris.jpg').waitFor()
  await screen.getByRole('button', {name: /Secret plans/}).click()
  const staging = page.getByRole('dialog', {name: 'Send files'})
  await staging.getByRole('checkbox', {name: /Include where it was taken/}).waitFor()
  assert.equal(await staging.getByLabel('Caption').inputValue(), 'look where I am')
  await shot('photo')
  await staging.getByRole('button', {name: 'Send', exact: true}).click()
  const photo = await until('Bob to get the photo', () => received().find(({msgtype}) => msgtype === 'm.image'))
  assert.deepEqual([photo.filename, photo.body], ['paris.jpg', 'look where I am'])
  assert.equal(await box.inputValue(), 'half a thought')
  step('a shared photo gets the same questions as one chosen in achat, and what was half written stays')

  await share(page, {text: 'never mind'})
  await screen.getByRole('button', {name: 'Discard'}).click()
  await screen.waitFor({state: 'detached'})
  await until('it to be gone', async () => !(await isKept()))
  await share(page, {text: 'still here when signing out'})
  await screen.getByText('still here when signing out').waitFor()
  await screen.getByRole('link', {name: 'Back to rooms'}).click()
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', {name: 'Sign out'}).click()
  await page.getByLabel('Server').waitFor()
  assert.equal(await isKept(), false)
  step('discarding it or signing out leaves nothing behind')
}
