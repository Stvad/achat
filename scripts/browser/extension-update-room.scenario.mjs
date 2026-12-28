// An extension that a conversation has gets a new version: one press for whoever updates it, and one for whoever has it on, who sees what changed.
import assert from 'node:assert/strict'
import {encryption, inConversation, openRoom, PASSWORD, until, verify} from './fixture.mjs'

const cake = (words, more = '') => `/**
 * @name Birthday cake
 * @description Shows a small cake below every message that says happy birthday.
 */
export default ({messageExtrasFacet, React: {createElement: h}}) => [
  messageExtrasFacet.of({
    id: 'birthday-cake/cake',
    place: 'below',
    Component: ({message}) => {
      const isWish = /happy birthday/i.test(message.body)
      return isWish ? h('small', null, '${words}') : null
    },
  }),${more}
]
// End`
const inMessage = (words, code) => `${words}\n\n\`\`\`\n${code}\n\`\`\``
const WIDE = {width: 1440, height: 900}
const NARROW = {width: 390, height: 844}

export const run = async ({context, page, app, gate, alice, bob, friendsRecoveryKey, signIn, unlock, step, shot}) => {
  await Promise.all([bob.setDisplayName('Robin'), alice.setDisplayName('June')])
  await verify(bob, alice)
  await verify(alice, bob)
  const {room_id: garden} = await alice.createRoom({name: 'Garden club', invite: [bob.getUserId()], initial_state: [encryption]})
  await bob.joinRoom(garden)
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Garden club/)

  const robins = await (await context.browser().newContext({viewport: NARROW})).newPage()
  await robins.goto(app)
  await robins.getByLabel('Server').fill(gate.url)
  await robins.getByRole('button', {name: 'Continue'}).click()
  await robins.getByLabel('Username').fill(bob.getUserId().slice(1).split(':')[0])
  await robins.getByLabel('Password').fill(PASSWORD)
  await robins.getByRole('button', {name: 'Sign in'}).click()
  await robins.getByRole('button', {name: 'Enter recovery key'}).click()
  await robins.getByLabel('Recovery key or passphrase').fill(friendsRecoveryKey)
  await robins.getByRole('button', {name: 'Unlock'}).click()
  await robins.getByLabel('Recovery key or passphrase').waitFor({state: 'detached'})
  await openRoom(robins, /Garden club/)

  const below = on => on.locator('.message', {hasText: 'happy birthday, Max!'}).locator('small')
  const under = words => page.locator('.message', {hasText: words}).locator('.extension-version')
  const mine = page.getByRole('region', {name: 'Your extensions'})
  const panelOf = on => on.getByRole('region', {name: 'Extensions', exact: true})
  const isUsable = on => until('what has just come to take taps', async () => await on.locator('[data-settling]').count() === 0)
  const inAll = async (label, of, bring) => {
    for (const [size, viewport] of [['wide', WIDE], ['narrow', NARROW]]) {
      await of.setViewportSize(viewport)
      for (const colorScheme of ['light', 'dark']) {
        await of.emulateMedia({colorScheme})
        await bring()
        await shot(`${label}-${size}-${colorScheme}`, of)
      }
    }
    await of.emulateMedia({colorScheme: 'light'})
    await of.setViewportSize(NARROW)
  }

  await bob.sendTextMessage(garden, 'happy birthday, Max!')
  await inConversation(page, 'happy birthday, Max!').waitFor()
  await bob.sendTextMessage(garden, inMessage('A cake, for all of us.', cake('🎂 cake for everyone')))
  await under('for all of us').getByRole('button', {name: 'Look at this extension'}).click()
  await mine.getByLabel('For everybody in a conversation').check()
  await mine.getByRole('button', {name: 'Offer it'}).click()
  await panelOf(page).getByRole('status').getByText('On.', {exact: true}).waitFor()
  await robins.getByRole('link', {name: 'This conversation has an extension'}).click()
  await isUsable(robins)
  await panelOf(robins).getByRole('button', {name: 'Turn on'}).click()
  await panelOf(robins).getByRole('status').getByText('On.', {exact: true}).waitFor()
  await robins.getByRole('button', {name: 'Back to the conversation'}).click()
  await until('the cake at him', async () => (await below(robins).allInnerTexts()).includes('🎂 cake for everyone'))
  step('June puts one into the conversation, and Robin turns it on')

  await bob.sendTextMessage(garden, inMessage('Now with candles.', cake('🕯️ cake with candles')))
  await page.goto(`${app}/#/room/${encodeURIComponent(garden)}`)
  const update = under('Now with candles').getByRole('button', {name: 'Update “Birthday cake” in “Garden club”'})
  await update.waitFor()
  await inAll('offered', page, () => update.scrollIntoViewIfNeeded())
  await update.click()
  await mine.getByText('It takes the place of the one with this name that’s there').waitFor()
  await mine.getByText('For you it’s on at once').waitFor()
  assert.equal(await mine.locator('ins').count(), 1)
  await inAll('updating', page, () => mine.getByText('It takes the place of the one').scrollIntoViewIfNeeded())
  await isUsable(page)
  await mine.getByRole('button', {name: 'Update', exact: true}).click()
  await panelOf(page).getByRole('status').getByText('On.', {exact: true}).waitFor()
  await page.goto(`${app}/#/room/${encodeURIComponent(garden)}`)
  await until('the candles at her', async () => (await below(page).allInnerTexts()).includes('🕯️ cake with candles'))
  assert.equal(await page.getByText('An extension of this conversation has changed').count(), 0, 'nobody asks her about what she has just read')
  await under('Now with candles').getByText('You have this version in “Garden club”.').waitFor()
  step('June updates it with one press, has it at once, and isn’t asked')

  const asked = robins.getByRole('link', {name: 'An extension of this conversation has changed'})
  await asked.waitFor()
  await until('the old one to stop at him', async () => !(await below(robins).allInnerTexts()).some(words => words.includes('cake')))
  await shot('asked', robins)
  await asked.click()
  const panel = panelOf(robins)
  await panel.getByText('What changed since the version you have: 1 line new, 1 line gone').waitFor()
  await panel.getByText('Like the one you have, it can do everything').waitFor()
  assert.equal(await panel.getByText(/^All of its code/).count(), 0)
  await inAll('what-changed', robins, () => panel.getByRole('heading', {name: 'Birthday cake'}).scrollIntoViewIfNeeded())
  await panel.getByRole('button', {name: 'Update', exact: true}).scrollIntoViewIfNeeded()
  await shot('what-changed-end', robins)
  await isUsable(robins)
  await panel.getByRole('button', {name: 'Update', exact: true}).click()
  await panel.getByRole('status').getByText('On.', {exact: true}).waitFor()
  await robins.getByRole('button', {name: 'Back to the conversation'}).click()
  await until('the candles at him', async () => (await below(robins).allInnerTexts()).includes('🕯️ cake with candles'))
  step('Robin, who has verified June, sees only what changed, and has it with one press')
  await robins.context().close()
}
