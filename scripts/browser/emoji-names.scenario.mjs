// Emoji by their names while writing, on a computer.
import assert from 'node:assert/strict'
import {fillSignIn, openRoom, until} from './fixture.mjs'

export const run = async ({context, app, gate, me, alice, bob, step, shot}) => {
  const {room_id: roomId} = await alice.createRoom({name: 'Exams', invite: [bob.getUserId()]}) // not encrypted, or this device would have to be unlocked first
  await bob.joinRoom(roomId)
  await bob.sendTextMessage(roomId, 'I passed!')
  const page = await (await context.browser().newContext({viewport: {width: 1000, height: 640}})).newPage()
  await page.goto(app)
  await fillSignIn(page, gate.url, me)
  await openRoom(page, /Exams/)
  const {keyboard} = page
  const box = page.getByLabel('Message', {exact: true})
  const options = page.getByRole('option')
  const isWritten = text => until(`“${text}” in the text box`, async () => await box.inputValue() === text)
    .catch(async error => { throw new Error(`${error.message}, not “${await box.inputValue()}”`) })
  await box.click()

  await keyboard.type('We did it :tada')
  await options.first().filter({hasText: '🎉 :tada:'}).waitFor()
  await shot('offered', page)
  await keyboard.press('Enter')
  await isWritten('We did it 🎉')
  await options.first().waitFor({state: 'detached'})
  await keyboard.type(' see you at 10:30, not :D')
  assert.equal(await options.count(), 0)
  await keyboard.press('Enter')
  await until('Bob to get it', () => bob.getRoom(roomId).getLiveTimeline().getEvents().some(event => event.getContent().body === 'We did it 🎉 see you at 10:30, not :D'))
  step('a colon and the start of a name offer emoji, and Enter takes the first')

  await keyboard.type('so :he')
  await options.nth(9).waitFor()
  await shot('several', page)
  await keyboard.press('ArrowUp')
  const isInSight = () => options.nth(9).evaluate(option => {
    const [{top, bottom}, list] = [option.getBoundingClientRect(), option.parentElement.getBoundingClientRect()]
    return option.ariaSelected === 'true' && top >= list.top && bottom <= list.bottom
  })
  await until('the last one, marked and in sight', isInSight)
  await keyboard.press('Escape')
  await options.first().waitFor({state: 'detached'})
  await box.fill('')

  await box.pressSequentially('yes ')
  await box.pressSequentially(':tada:')
  await isWritten('yes 🎉')
  const mod = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform)) ? 'Meta' : 'Control'
  await keyboard.press(`${mod}+z`)
  // Playwright's WebKit on a Mac undoes everything at once, in a page without achat too.
  if (process.platform !== 'darwin' || context.browser().browserType().name() !== 'webkit') {
    await isWritten('yes :tada:')
    await keyboard.type('!')
    await isWritten('yes :tada:!')
    await keyboard.press('Backspace')
    await isWritten('yes :tada:')
    assert.equal(await options.count(), 0)
    for (let i = 0; i < ':tada:'.length; i++) await keyboard.press('Shift+ArrowLeft')
    await keyboard.press(`${mod}+b`)
    await isWritten('yes **:tada:**')
    await keyboard.press(`${mod}+b`)
    await isWritten('yes :tada:')
    await keyboard.press('ArrowRight')
    await keyboard.type('!')
    await isWritten('yes :tada:!')
  }
  await box.fill('')
  step('a name written to its end becomes the emoji, and undo takes that back for good')

  await box.pressSequentially('`:tada:` and :fire:')
  await isWritten('`:tada:` and 🔥')
  await box.fill('')
  await keyboard.type(':tada: :fire: ok :tada:') // as fast as it goes
  await keyboard.press('Enter')
  await until('Bob to get the emoji', () => bob.getRoom(roomId).getLiveTimeline().getEvents().some(event => event.getContent().body === '🎉 🔥 ok 🎉'))
  await box.fill('')
  step('not in code')
}
