// @room: who may use it, what it sends, and what it looks like for those it reaches.
import assert from 'node:assert/strict'
import {device, encryption, menuOf, openRoom, until} from './fixture.mjs'

export const run = async ({page, app, alice, bob, signIn, unlock, step, shot, homeserver}) => {
  const {room_id: room} = await alice.createRoom({name: 'Trip', invite: [bob.getUserId()], initial_state: [encryption]})
  await bob.joinRoom(room)
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Trip/)
  const box = page.getByLabel('Message', {exact: true})
  const everyone = page.getByRole('option', {name: /@room/})

  await box.pressSequentially('@')
  await page.getByRole('option', {name: new RegExp(bob.getUserId().slice(1, 4))}).waitFor()
  assert.equal(await everyone.count(), 0, 'with one other person, their name says the same')
  const carol = await device(homeserver, `carol-${alice.getUserIdLocalpart()}`, {register: true})
  await alice.invite(room, carol.getUserId())
  await carol.joinRoom(room)
  await until('three people', async () => {
    await box.fill('')
    await box.pressSequentially('dinner? @every')
    return page.getByText('Everyone here, 3 people').waitFor({timeout: 1000}).then(() => true, () => false)
  })
  await shot('suggestion')
  await everyone.click()
  assert.equal(await box.inputValue(), 'dinner? @room ')
  const notice = page.getByText('@room notifies all 2 others here.')
  await notice.waitFor()
  await shot('notice')
  await box.pressSequentially('at 8')
  await page.getByRole('button', {name: 'Send'}).click()
  const events = client => client.getRoom(room)?.getLiveTimeline().getEvents() ?? []
  const sent = await until('Bob to get it', () => events(bob).find(e => e.getContent().body === 'dinner? @room at 8'))
  assert.deepEqual(sent.getContent()['m.mentions'], {room: true})
  step('whoever may can tell everyone, once there are several')

  await until('it to be sent', () => page.locator('.message[data-status=sent]', {hasText: 'at 8'}).count())
  await (await menuOf(page, 'at 8')).getByRole('button', {name: 'Edit'}).click()
  await box.fill('dinner? @room at 9')
  assert.equal(await notice.count(), 0, 'who was told isn’t told again')
  await page.getByRole('button', {name: 'Send'}).click()
  const edit = await until('the edit', () => events(bob).map(e => e.getContent()['m.new_content'] ? e.getContent() : e.replacingEvent()?.getContent()).find(content => content?.['m.new_content']?.body === 'dinner? @room at 9'))
  assert.deepEqual(edit['m.new_content']['m.mentions'], {room: true}, 'editing keeps it')
  assert.ok(!edit['m.mentions']?.room, 'but doesn’t tell everyone again')
  step('editing keeps it, and tells nobody twice')

  // Added by an edit, and then edited again.
  const change = async (from, to) => {
    await until('it to be sent', () => page.locator('.message[data-status=sent]', {hasText: from}).count())
    await (await menuOf(page, from)).getByRole('button', {name: 'Edit'}).click()
    await box.fill(to)
    await page.getByRole('button', {name: 'Send'}).click()
    return until(`the edit to “${to}”`, () => events(bob).map(e => e.getContent()['m.new_content'] ? e.getContent() : e.replacingEvent()?.getContent()).find(content => content?.['m.new_content']?.body === to))
  }
  await box.fill('bring food')
  await page.getByRole('button', {name: 'Send'}).click()
  assert.deepEqual((await change('bring food', 'bring food @room'))['m.mentions'], {room: true})
  assert.ok(!(await change('bring food @room', 'bring drinks @room'))['m.mentions']?.room, 'they know already')
  step('an edit can tell everyone, and the next one doesn’t again')

  await alice.setPowerLevel(room, bob.getUserId(), 50)
  await bob.sendMessage(room, {msgtype: 'm.text', body: 'I may: @room', 'm.mentions': {room: true}})
  await page.locator('.message', {hasText: 'I may'}).locator('.mention.me', {hasText: '@room'}).waitFor()
  await carol.sendMessage(room, {msgtype: 'm.text', body: 'I may not: @room', 'm.mentions': {room: true}})
  await page.locator('.message', {hasText: 'I may not'}).waitFor()
  // As loud as the real thing, because it names this person too.
  await carol.sendMessage(room, {msgtype: 'm.text', body: `I still may not: @room ${alice.getUserId()}`, format: 'org.matrix.custom.html', formatted_body: `I still may not: @room <a href="https://matrix.to/#/${alice.getUserId()}">Alice</a>`, 'm.mentions': {room: true, user_ids: [alice.getUserId()]}})
  const loud = page.locator('.message', {hasText: 'I still may not'})
  await loud.locator('.mention.me', {hasText: 'Alice'}).waitFor()
  assert.equal(await loud.locator('.mention', {hasText: '@room'}).count(), 0)
  assert.equal(await page.locator('.message', {hasText: 'I may not'}).locator('.mention').count(), 0)
  await shot('received')
  step('it stands out only from someone who may')
}
