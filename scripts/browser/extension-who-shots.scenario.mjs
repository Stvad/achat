// Scratch, not for main: pictures of who has an extension on, with made-up people, chats and extensions.
import {createHash} from 'node:crypto'
import {device, encryption, press, until} from './fixture.mjs'

const hashOf = data => createHash('sha256').update(data).digest('hex')
const code = nth => `/**
 * @name Seed counter
 * @description Counts the seeds that are mentioned in a chat.
 */
export default ({messageExtrasFacet, React: {createElement: h}}) => messageExtrasFacet.of({
  id: 'seed-counter/line',
  place: 'below',
  Component: ({message}) => (message.mine ? h('small', null, '🌱 ${nth * 20}') : null),
})
// End`
const SIZES = [['phone', 390, 844], ['computer', 1280, 860]]
const OURS = 'dev.achat.extensions'

export const run = async ({page, homeserver, app, alice, bob, signIn, unlock, step, shot}) => {
  const others = await Promise.all(['mira', 'tom', 'june', 'ravi'].map(who => device(homeserver, `${who}-${bob.getUserIdLocalpart()}`, {register: true})))
  const [mira, tom, june, ravi] = others
  await Promise.all([[alice, 'Vera'], [bob, 'Ann'], [mira, 'Mira'], [tom, 'Tom'], [june, 'June'], [ravi, 'Ravi']].map(([client, name]) => client.setDisplayName(name)))
  const {room_id: garden} = await bob.createRoom({name: 'Garden club', invite: [alice, ...others].map(client => client.getUserId()), initial_state: [encryption], power_level_content_override: {users: {[alice.getUserId()]: 100}}})
  for (const client of [alice, ...others]) await client.joinRoom(garden)
  await until('all to be there', () => [alice, bob, ...others].every(client => client.getRoom(garden)?.getJoinedMemberCount() === 6))
  const sent = []
  const put = async nth => {
    const before = sent.at(-1)
    const {event_id: eventId} = await bob.sendEvent(garden, 'm.room.message', {msgtype: 'm.notice', 'dev.achat.extension': {id: 'seeds', source: code(nth), ...(before && {after: before.version, afterId: before.eventId})},
      body: before ? 'Shared a new version of the extension “Seed counter” with this chat. In achat, everyone can look at it and decide whether to update.' : 'Shared the extension “Seed counter” with this chat. In achat, everyone can look at it and decide whether to turn it on.'})
    sent.push({eventId, version: hashOf(JSON.stringify(['seeds', code(nth), before?.version ?? null]))})
    await bob.sendStateEvent(garden, 'dev.achat.room.extension', {event: eventId}, 'seeds')
  }
  await page.goto(app)
  await signIn()
  await unlock()
  for (const nth of [1, 2, 3]) await put(nth)
  const create = bob.getRoom(garden).currentState.getStateEvents('m.room.create', '').getId()
  /** As their achat does. */
  const tell = (client, nth) => client.sendEvent(garden, 'dev.achat.value', {values: {[OURS]: {[client.getUserId()]: JSON.stringify([Date.now(), nth ? `seeds ${sent[nth - 1].eventId}` : ''])}}, 'dev.achat.by_extension': {}, 'm.relates_to': {rel_type: 'm.replace', event_id: create}})
  await tell(bob, 3)
  await tell(mira, 3)
  await tell(tom, 1)
  await tell(june, 0)

  const all = async (name, at) => {
    for (const [size, width, height] of SIZES) {
      await page.setViewportSize({width, height})
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({colorScheme})
        await page.waitForTimeout(700)
        if (at) await at().evaluate(element => element.scrollIntoView({block: 'center'})).catch(() => {})
        await page.waitForTimeout(500)
        await shot(`${name}-${size}-${colorScheme}`)
      }
    }
    await page.setViewportSize({width: 390, height: 844})
    await page.emulateMedia({colorScheme: 'light'})
  }
  /** So that the other pictures still come. */
  const part = async (name, act) => {
    try {
      await act()
      step(name)
    } catch (error) {
      await shot(`${name.replaceAll(' ', '-')}-went-wrong`)
      step(`${name}: ${String(error.message).slice(0, 600)}`)
    }
  }
  const button = name => page.getByRole('button', {name}).or(page.getByRole('link', {name})).last()
  const who = () => page.locator('.who-uses')
  const go = async path => {
    await page.goto(`${app}/#/room/${encodeURIComponent(garden)}${path}`)
    await page.waitForTimeout(2500)
  }
  await page.setViewportSize({width: 390, height: 844})
  await part('before turning on', async () => {
    await go('')
    await go('/extensions')
    await who().waitFor()
    await all('1-before')
    await all('1-before-yes', () => button(/^Turn on/))
    step(`it says: ${await who().innerText()}`)
  })
  await part('after turning on', async () => {
    await press(button(/^Turn on/))
    await page.waitForTimeout(2000)
    step(`it says: ${await who().innerText()}`)
    await all('2-on', who)
  })
  await part('who has it', async () => {
    await press(button('Who has it'))
    await page.waitForTimeout(1500)
    step(`it says: ${await page.locator('.uses-which').innerText()}`)
    await all('3-who', who)
  })
  await part('what the others get', async () => {
    const valuesOf = client => client.getRoom(garden).getLiveTimeline().getEvents().filter(event => event.getType() === 'dev.achat.value' && event.getSender() === alice.getUserId())
    await until('hers to come', () => valuesOf(bob).length > 0, 30_000)
    await page.waitForTimeout(6000)
    const got = valuesOf(bob)
    step(`${got.length} event(s), ${got[0].isEncrypted() ? 'encrypted' : 'NOT encrypted'}, ${JSON.parse(got[0].getContent().values[OURS][alice.getUserId()])[1] === `seeds ${sent[2].eventId}` ? 'with the third version' : 'WRONG'}`)
  })
  await part('the versions', async () => {
    await press(button('Versions'))
    await page.waitForTimeout(2000)
    await all('4-versions', () => page.locator('.versions').first())
  })
  await part('the chat', async () => {
    await go('')
    await all('5-chat')
  })
  await part('turned off', async () => {
    await go('/extensions')
    await press(button(/^Turn off/))
    await page.waitForTimeout(6000)
    step(`it says: ${await who().innerText()}`)
  })
  for (const client of others) client.stopClient()
}
