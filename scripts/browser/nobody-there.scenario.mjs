// Writing to an address with a mistake in it: one that nobody has, and one on a server that doesn't exist.
import assert from 'node:assert/strict'

export const run = async ({page, app, bob, signIn, unlock, step, shot}) => {
  const bobId = bob.getUserId()
  const wrong = bobId.replace('bob', 'bbo')
  const nowhere = '@name:nowhere.invalid' // the only server that the test server looks for (homeserver.mjs)
  const nobody = `Nobody has the address ${wrong}. Check the spelling.`
  const unsure = `The server nowhere.invalid doesn’t say whether ${nowhere} exists. Check the spelling before you try it.`
  const box = page.getByLabel('Find a person')
  const people = page.locator('.people .person-row').filter({hasText: '@'})
  const inBothColours = async name => {
    for (const colorScheme of ['dark', 'light']) {
      await page.emulateMedia({colorScheme})
      await shot(`${name}-${colorScheme}`)
    }
  }
  await page.goto(app)
  await signIn()
  await unlock()

  await page.getByRole('link', {name: 'New chat'}).click()
  await box.fill(wrong)
  await page.getByText(nobody).waitFor()
  assert.equal(await people.count(), 0, 'nobody is offered')
  assert.equal(await box.inputValue(), wrong)
  await inBothColours('nobody')
  step('an address that nobody has says so, offers nobody, and stays to be corrected')

  await box.fill(nowhere)
  await page.getByText(unsure).waitFor()
  await inBothColours('unsure')
  await people.click()
  await page.getByRole('alert').getByText(`The server nowhere.invalid doesn’t answer, so ${nowhere} couldn’t be invited. Check the spelling, or try again later.`).waitFor()
  assert.equal(await box.inputValue(), nowhere)
  await inBothColours('not-started')
  step('one on a server that doesn’t answer can be tried, and says for people why it failed')

  await box.fill('')
  await people.filter({hasText: bobId}).waitFor()
  assert.equal(await people.count(), 1, 'only Bob is somebody you know')
  await box.fill(bobId)
  await people.filter({hasText: bobId}).click()
  await page.getByLabel('Message', {exact: true}).waitFor()
  step('what was only typed isn’t among the people you know, and the right address leads to the chat')

  await page.goto(`${app}/#/screen/join/${encodeURIComponent(`https://matrix.to/#/${wrong}`)}`)
  await page.getByText(nobody).waitFor()
  assert.equal(await page.getByRole('button', {name: 'Send a message'}).count(), 0)
  await inBothColours('link')
  await page.getByLabel('Address or link').fill(bobId)
  await page.getByRole('button', {name: 'Look'}).click()
  await page.getByRole('button', {name: 'Send a message'}).waitFor()
  step('a link to nobody says so too, and its address can be corrected there')

  await page.goto(`${app}/#/screen/new-group`)
  await page.getByLabel('Name', {exact: true}).fill('Film night')
  await box.fill(wrong)
  await page.getByText(nobody).waitFor()
  assert.equal(await people.count(), 0)
  const below = async text => (await page.getByText(text).boundingBox()).y - (await box.boundingBox()).y
  assert.ok(await below(nobody) < 100, 'it stands where the person would')
  await inBothColours('group-nobody')
  await box.fill(nowhere)
  await page.getByText(unsure).waitFor()
  assert.ok(await below(unsure) < 100)
  await inBothColours('group-unsure')
  await people.click()
  await page.getByRole('button', {name: `${nowhere} is in it. Leave out`}).waitFor()
  await page.getByRole('button', {name: /^Create group/}).click()
  await page.getByRole('alert').getByText(/^The server nowhere\.invalid doesn’t answer/).waitFor()
  await inBothColours('group')
  step('a new group says the same')
}
