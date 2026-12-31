// Roles and banning: what's offered to whom, what it says, and that it holds for the other person.
import assert from 'node:assert/strict'
import {encryption, until} from './fixture.mjs'

export const run = async ({page, app, alice, bob, signIn, unlock, step, shot}) => {
  const [aliceId, bobId] = [alice.getUserId(), bob.getUserId()]
  const make = async options => {
    const {room_id: id} = await alice.createRoom({invite: [bobId], initial_state: [encryption], ...options})
    await bob.joinRoom(id)
    return id
  }
  const room = await make({name: 'Workshop', room_version: '12'})
  // Where whoever made the room is an admin like any other.
  const old = await make({name: 'Old workshop', room_version: '11'})
  const levelOf = async (id, where = room) => (await alice.getStateEvent(where, 'm.room.power_levels', '')).users?.[id] ?? 0

  await page.goto(app)
  await signIn()
  await unlock()
  const open = id => page.goto(`${app}/#/room/${encodeURIComponent(id)}/about`)
  await open(room)
  const people = page.getByRole('region', {name: 'People'})
  const bobs = people.getByRole('button', {name: new RegExp(bobId.slice(1, bobId.indexOf(':')))})
  const menuOf = async row => {
    const menu = page.getByRole('dialog', {name: 'Person options'})
    // Right after a menu closed, a press on what lay under it counts as the second half of a double click, and is dropped.
    await until('the menu', async () => await menu.isVisible() || (await row.click(), menu.isVisible()))
    return menu
  }
  /** Presses it, and answers what it asks. Resolves to the question. */
  const press = async (row, name, yes = true) => {
    const menu = await menuOf(row)
    const asked = new Promise(resolve => page.once('dialog', async dialog => {
      resolve(dialog.message())
      await (yes ? dialog.accept() : dialog.dismiss())
    }))
    await menu.getByRole('button', {name}).click()
    const question = await asked
    await menu.waitFor({state: 'detached'})
    return question
  }

  await (await menuOf(bobs)).getByRole('button', {name: 'Make admin'}).waitFor()
  await shot('menu')
  await page.keyboard.press('Escape')
  assert.match(await press(bobs, 'Make moderator', false), /can then remove people, ban them/)
  assert.equal(await levelOf(bobId), 0, 'a No changes nothing')
  await press(bobs, 'Make moderator')
  await bobs.getByText('Moderator').waitFor()
  assert.equal(await levelOf(bobId), 50)
  await shot('moderator')
  assert.doesNotMatch(await press(bobs, 'Take away the role of moderator'), /take this back/)
  await until('the role to be gone', async () => await levelOf(bobId) === 0)
  await bobs.getByText('Moderator').waitFor({state: 'detached'})
  step('someone can be given a role, and it can be taken away')

  await press(bobs, 'Ban from this room', false)
  assert.equal(bob.getRoom(room).getMyMembership(), 'join', 'a No bans nobody')
  assert.match(await press(bobs, 'Ban from this room'), /can’t come back until someone lifts the ban/)
  const banned = people.getByRole('list', {name: 'Banned'}).getByRole('button')
  await banned.waitFor()
  await until('Bob to be banned', () => bob.getRoom(room).getMyMembership() === 'ban')
  await assert.rejects(alice.invite(room, bobId))
  await shot('banned')
  await press(banned, 'Lift the ban')
  await banned.waitFor({state: 'detached'})
  await alice.invite(room, bobId)
  await bob.joinRoom(room)
  await bobs.getByText('Invited').waitFor({state: 'detached'})
  step('someone who is banned can’t come back until the ban is lifted')

  assert.doesNotMatch(await press(bobs, 'Make admin'), /take this back/)
  await bobs.getByText('Admin').waitFor()
  await press(bobs, 'Make moderator instead')
  await bobs.getByText('Moderator').waitFor()
  assert.equal(await (await menuOf(people.getByRole('button', {name: /\(you\)/}))).getByRole('button', {name: /role|moderator/}).count(), 0, 'who made it can’t stop being that')
  await page.keyboard.press('Escape')
  step('whoever made a new room stays above its admins')

  await open(old)
  await page.getByRole('heading', {name: 'Old workshop', level: 3}).waitFor()
  assert.match(await press(people.getByRole('button', {name: /\(you\)/}), 'Give up your role', false), /Nobody else here could give it back/)
  assert.match(await press(bobs, 'Make admin'), /only they can give it up/)
  await bobs.getByText('Admin').waitFor()
  const menu = await menuOf(bobs)
  await menu.getByRole('button', {name: 'Copy Matrix id'}).waitFor()
  for (const name of [/^Make/, /role/, /^Ban/, /^Remove/]) assert.equal(await menu.getByRole('button', {name}).count(), 0, `${name} isn't offered for another admin`)
  await page.keyboard.press('Escape')
  const mine = people.getByRole('button', {name: /\(you\)/})
  await mine.getByText('Admin').waitFor()
  assert.match(await press(mine, 'Give up your role'), /can’t take this back yourself/)
  await until('Alice to be nobody special', async () => await levelOf(aliceId, old) === 0)
  await mine.getByText('Admin').waitFor({state: 'detached'})
  const left = await menuOf(bobs)
  await left.getByRole('button', {name: 'Copy Matrix id'}).waitFor()
  assert.equal(await left.getByRole('button', {name: /^Ban|^Remove|^Make/}).count(), 0)
  step('nobody is offered what they may not do')
}
