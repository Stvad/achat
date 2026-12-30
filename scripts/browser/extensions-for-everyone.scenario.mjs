// An admin lets everyone in a conversation offer extensions there, and takes that back.
import assert from 'node:assert/strict'
import {encryption, openRoom, until} from './fixture.mjs'

const TYPE = 'dev.achat.room.extension'

export const run = async ({app, alice, bob, signIn, unlock, step, shot, page}) => {
  const {room_id: club} = await alice.createRoom({name: 'Garden club', invite: [bob.getUserId()], initial_state: [encryption]})
  const {room_id: other} = await bob.createRoom({name: 'Elsewhere', invite: [alice.getUserId()], initial_state: [encryption]})
  await Promise.all([bob.joinRoom(club), alice.joinRoom(other)])
  const rules = () => alice.getStateEvent(club, 'm.room.power_levels', '')
  const before = await rules()
  const offer = id => bob.sendStateEvent(club, TYPE, {}, id)
  await assert.rejects(offer('a'), 'he has no role')

  await page.goto(app)
  await signIn()
  await unlock()
  const openPanel = async name => {
    await openRoom(page, name)
    await page.getByRole('main').getByRole('heading').getByRole('link').click()
    await page.getByRole('link', {name: 'Extensions', exact: true}).click()
    return page.getByRole('region', {name: 'Extensions'})
  }
  const panel = await openPanel(/Garden club/)
  const box = panel.getByRole('checkbox', {name: 'Everyone here may offer extensions'})
  await box.waitFor()
  assert.equal(await box.isChecked(), false)
  await box.scrollIntoViewIfNeeded()
  await shot('off')
  const answer = yes => new Promise(resolve => page.once('dialog', async dialog => {
    resolve(dialog.message())
    await (yes ? dialog.accept() : dialog.dismiss())
  }))
  let asked = answer(false)
  await box.click()
  assert.match(await asked, /remove them for everyone/)
  assert.deepEqual(await rules(), before, 'a No changes nothing')
  asked = answer(true)
  await box.click()
  await asked
  await panel.getByText('They may also replace and remove').waitFor()
  await shot('on')
  assert.deepEqual(await rules(), {...before, events: {...before.events, [TYPE]: 0}}, 'nothing else changes')
  await offer('a')
  step('an admin lets everyone, and then someone without a role may')

  await box.click()
  await panel.getByText('Only people whose role allows it').waitFor()
  await until('the rule to be back', async () => (await rules()).events[TYPE] === 50)
  await assert.rejects(offer('b'))
  step('and takes it back')

  await page.goto(`${app}/#/`)
  const theirs = await openPanel(/Elsewhere/)
  await theirs.getByText('This one has none').waitFor()
  await theirs.getByText('An extension is a small program').waitFor()
  assert.equal(await theirs.getByRole('checkbox').count(), 0)
  step('who has no role doesn’t see the switch')
}
