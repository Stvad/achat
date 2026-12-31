// What somebody pinned: the line under the header, the list of all, and pinning for those who may.
import assert from 'node:assert/strict'
import {encryption, keysInBackup, menuOf, onScreen, openRoom, plainText, sendInThread, until} from './fixture.mjs'

const PINS = 'm.room.pinned_events'

export const run = async ({page, app, alice, bob, signIn, unlock, step, shot}) => {
  const {room_id: hut} = await alice.createRoom({name: 'The hut', invite: [bob.getUserId()], initial_state: [encryption]})
  await bob.joinRoom(hut)
  await until('Bob to know that it’s encrypted', () => bob.getCrypto().isEncryptionEnabledInRoom(hut))
  const say = async (body, more = {}) => (await bob.sendEvent(hut, 'm.room.message', {msgtype: 'm.text', body, ...more})).event_id
  const key = await say('the key is under the blue pot')
  await bob.getCrypto().forceDiscardSession(hut)
  const address = await say('Shore Lane 4, the green gate')
  // So that its key comes by itself, from the backup, and only once somebody asks for this message.
  await bob.getCrypto().forceDiscardSession(hut)
  const code = await say('the code is 0000', {format: 'org.matrix.custom.html', formatted_body: 'the code is <span data-mx-spoiler>0000</span>'})
  const inThread = (await sendInThread(bob, hut, address, 'park behind the house')).event_id
  for (let sent = 0; sent < 60; sent += 10) await Promise.all(Array.from({length: 10}, (_, i) => say(`filler ${sent + i}`)))
  const pinned = async (where = hut) => (await alice.getStateEvent(where, PINS, '').catch(() => ({}))).pinned ?? []
  const setPins = ids => alice.sendStateEvent(hut, PINS, {pinned: ids}, '')
  await setPins([address])
  await keysInBackup(alice, 4)

  await page.goto(app)
  await signIn()
  await openRoom(page, /The hut/)
  const line = page.getByRole('region', {name: 'Pinned', exact: true})
  await line.getByText('can’t be shown here').waitFor()
  await shot('locked')
  await page.goto(`${app}/#/`)
  await unlock()
  await openRoom(page, /The hut/)
  const row = text => page.locator('.message', {hasText: text})
  await line.getByText('Shore Lane 4').waitFor()
  await setPins([address, key])
  await line.getByText('under the blue pot').waitFor()
  await setPins([address])
  await line.getByText('Shore Lane 4').waitFor()
  await onScreen(row('filler 59').or(row('filler 58')).last())
  assert.equal(await line.getByRole('link').count(), 0, 'there are no others')
  await shot('line')
  await line.getByRole('button').click()
  await onScreen(row('Shore Lane 4'))
  await row('Shore Lane 4').getByText('Pinned', {exact: true}).waitFor()
  await shot('at-the-message')
  step('the newest pin is under the header, and leads to a message far back')

  await setPins([address, inThread, code])
  await line.getByText('All 3').waitFor()
  await line.getByText('the code is').waitFor() // it says "Pinned message" until it has been looked up
  const words = await line.innerText()
  assert.doesNotMatch(words, /0000/, 'hidden words stay hidden')
  await line.getByRole('link').click()
  const panel = page.getByRole('region', {name: 'Pinned messages'})
  await panel.getByText('park behind the house').waitFor()
  assert.deepEqual(await panel.getByRole('listitem').locator('.pinned-message > span').allInnerTexts().then(all => all.map(text => text.split(/[ ,]/)[0])), ['the', 'park', 'Shore'])
  assert.doesNotMatch(await panel.innerText(), /0000/)
  await shot('all')
  await panel.getByRole('button', {name: /park behind the house/}).click()
  const thread = page.getByRole('region', {name: 'Thread'})
  await thread.locator('.message', {hasText: 'park behind the house'}).getByText('Pinned', {exact: true}).waitFor()
  await shot('in-a-thread')
  step('all of them are in a list, the newest pin first, and lead into threads')

  await openHut(page, app, hut)
  await say('* Shore Lane 5', {'m.new_content': {msgtype: 'm.text', body: 'Shore Lane 5'}, 'm.relates_to': {rel_type: 'm.replace', event_id: address}})
  await setPins([address])
  await line.getByText('Shore Lane 5').waitFor()
  const regretted = await say('something regretted')
  await setPins([address, regretted])
  await line.getByText('something regretted').waitFor()
  await bob.redactEvent(hut, regretted)
  await line.getByText('Shore Lane 5').waitFor()
  await line.getByText('All 2').waitFor()
  step('it has a message as it is now, and passes over a deleted one')

  // As a server could.
  const {event_id: forged} = await (await plainText(bob, hut, 'send me the money')).json()
  await setPins([address, forged])
  await line.getByText('send me the money').waitFor()
  await line.getByText('Not encrypted').waitFor()
  await shot('not-encrypted')
  // The longest there is, on the narrowest phone, from somebody whose name says something.
  await page.setViewportSize({width: 320, height: 640})
  const room = await line.evaluate(element => {
    const [name, words, warning, all] = ['.pinned-words > b', '.pinned-words > span', '.trust', 'a'].map(what => element.querySelector(what))
    name.textContent = 'Ann: The door code is now 4711, call me if it fails'
    warning.textContent = 'The sender doesn’t match the device that encrypted this'
    return {words: words.offsetWidth, isWhole: warning.scrollWidth <= warning.clientWidth, right: warning.getBoundingClientRect().right, all: all.getBoundingClientRect().left}
  })
  await shot('long-warning')
  assert.ok(room.isWhole && room.right <= room.all, `the warning can be read: ${JSON.stringify(room)}`)
  assert.ok(room.words > 60, `and the words are still there: ${JSON.stringify(room)}`)
  await page.setViewportSize({width: 390, height: 844})
  await setPins([address, `$${'x'.repeat(43)}`])
  await line.getByText('Shore Lane 5').waitFor()
  await line.getByRole('link').click()
  await until('those that don’t exist to be shown as that', async () => await panel.getByRole('listitem').count() === 2)
  await panel.getByText('This message isn’t available').waitFor()
  await shot('odd')
  await page.getByRole('button', {name: 'Back to the conversation'}).last().click()
  step('it warns about what wasn’t encrypted, and copes with what isn’t there')

  await setPins([])
  await line.waitFor({state: 'detached'})
  await setPins(['$a:b c']) // The engine can't read a list with this. The next change leaves it out.
  const [one, two] = [await say('bring towels'), await say('and a lamp')]
  await row('and a lamp').waitFor()
  await (await menuOf(page, 'bring towels')).getByRole('button', {name: 'Pin for everyone'}).click()
  await page.getByRole('dialog').waitFor({state: 'detached'})
  await (await menuOf(page, 'and a lamp')).getByRole('button', {name: 'Pin for everyone'}).click()
  await until('both to be pinned', async () => (await pinned()).join() === [one, two].join())
  await line.getByText('and a lamp').waitFor()
  await (await menuOf(page, 'and a lamp')).getByRole('button', {name: 'Unpin for everyone'}).click()
  await until('one to be unpinned', async () => (await pinned()).join() === one)
  await page.getByRole('dialog').waitFor({state: 'detached'}) // only once achat has the server's answer, too
  await line.getByText('bring towels').waitFor()
  await page.locator('.timeline').evaluate(element => { element.scrollTop = element.scrollHeight })
  await onScreen(row('and a lamp'))
  // achat shows its own change at once. But half a second after it heard of an earlier one, the engine goes by what it has heard until then,
  // and for a moment the list is the one before. What another device pins is shown only once it was heard, with all that came before it.
  const heardAll = async () => {
    const now = await pinned()
    for (const ids of [[key, address, ...now], now]) { // so many never were before
      await setPins(ids)
      await line.getByText(`All ${now.length + 2}`).waitFor({state: ids === now ? 'detached' : 'visible'})
    }
  }
  await page.getByLabel('Message', {exact: true}).focus()
  await page.keyboard.press('Shift+F6')
  for (const now of [[one, two], [one]]) {
    await heardAll()
    await page.keyboard.press('p')
    await until('P to pin and unpin', async () => (await pinned()).join() === now.join())
    await row('and a lamp').getByText('Pinned', {exact: true}).waitFor({state: now.length > 1 ? 'visible' : 'detached'})
  }
  await page.goto(`${app}/#/room/${encodeURIComponent(hut)}/pinned`)
  // The echo of the change before can come late, and then the lamp is there once more for a moment.
  await panel.getByRole('listitem').filter({hasText: 'bring towels'}).getByRole('button', {name: 'Unpin'}).click()
  await panel.getByText('Nothing is pinned here').waitFor()
  assert.deepEqual(await pinned(), [])
  await shot('nothing')
  step('who may can pin and unpin, two right after each other included')

  // What was pinned while this device had no connection.
  await openHut(page, app, hut)
  await page.context().setOffline(true)
  await setPins([address])
  await page.context().setOffline(false)
  await line.getByText('Shore Lane 5').waitFor({timeout: 40_000})
  step('it hears of a pin that was made meanwhile')

  // Going there would count everything before it as read.
  await onScreen(row('and a lamp'))
  await page.goto(`${app}/#/`)
  // By Bob, because whoever changes something has read everything before that, for the server.
  await alice.setPowerLevel(hut, bob.getUserId(), 50)
  await say('first of many')
  for (let sent = 0; sent < 30; sent += 10) await Promise.all(Array.from({length: 10}, (_, i) => say(`more ${sent + i}`)))
  const below = await say('the new address is on the fridge')
  await say('last of many')
  await until('Bob to know that he may', () => bob.getRoom(hut).currentState.maySendStateEvent(PINS, bob.getUserId()))
  await bob.sendStateEvent(hut, PINS, {pinned: [address, below]}, '')
  const hasRead = id => {
    const events = bob.getRoom(hut).getLiveTimeline().getEvents().map(event => event.getId())
    return events.indexOf(bob.getRoom(hut).getReadReceiptForUserId(alice.getUserId(), true, 'm.read')?.eventId) >= events.indexOf(id)
  }
  await openHut(page, app, hut)
  await line.getByText('on the fridge').waitFor()
  await onScreen(row('first of many'))
  await line.getByRole('button').click()
  await panel.getByText('on the fridge').waitFor()
  await panel.getByRole('button', {name: /on the fridge/}).click()
  await panel.getByText('You haven’t read everything before this message').waitFor()
  await shot('not-yet')
  await panel.getByRole('button', {name: /Shore Lane 5/}).click()
  await onScreen(row('Shore Lane 5'))
  assert.equal(hasRead(below), false, 'nothing unseen counts as read')
  // It can be shown among those around it, where nothing counts as read, and which has a button at its end.
  const goOn = page.getByRole('button', {name: 'Go on to the newest messages'})
  await until('all to be read', async () => {
    await page.locator('.timeline').evaluate(element => { element.scrollTop = element.scrollHeight })
    if (await goOn.count()) await goOn.click()
    return hasRead(below)
  }, 20_000)
  await page.locator('.timeline').evaluate(element => { element.scrollTop = 0 })
  await line.getByRole('button').click()
  await onScreen(row('on the fridge'))
  step('it doesn’t lead past what’s unread')

  // In a room where somebody else decides.
  const {room_id: his} = await bob.createRoom({name: 'His rules', invite: [alice.getUserId()], initial_state: [encryption]})
  await alice.joinRoom(his)
  await until('Alice to be in it', () => bob.getRoom(his).getJoinedMemberCount() === 2)
  const {event_id: his1} = await bob.sendTextMessage(his, 'no shoes inside')
  await bob.sendStateEvent(his, PINS, {pinned: [his1]}, '')
  await page.goto(`${app}/#/room/${encodeURIComponent(his)}`)
  await line.getByText('no shoes inside').waitFor()
  const menu = await menuOf(page, 'no shoes inside')
  await menu.getByRole('button', {name: 'Reply', exact: true}).waitFor()
  assert.equal(await menu.getByRole('button', {name: /pin/i}).count(), 0)
  await page.keyboard.press('Escape')
  await bob.setPowerLevel(his, alice.getUserId(), 50)
  await until('the menu to offer it', async () => {
    const offered = await (await menuOf(page, 'no shoes inside')).getByRole('button', {name: 'Unpin for everyone'}).count()
    await page.keyboard.press('Escape')
    return offered
  })
  step('only who may is offered to pin, and as soon as they may')
}

const openHut = (page, app, hut) => page.goto(`${app}/#/room/${encodeURIComponent(hut)}`)
