// What leaves the app of a text, and comes in. The text box is in src/app/Composer.test.tsx and useSuggestions.test.tsx, and with a real keyboard in the scenario `writing`.
import {Window} from 'happy-dom'
import {expect, it, onTestFinished, vi} from 'vitest'
import {APPROVAL_PAGE, cardOf} from '../src/features/pullRequests/pullCard.ts'
import type {Changes, Pull} from '../worker/claude/github.ts'
import {brief, describe} from '../worker/claude/report.ts'
import {inWords} from '../worker/claude/words.ts'
import {type Achat, people, soon} from './achat.ts'
import {encryption} from './shared.ts'

it('mentions somebody and formats, also in a change to it, and tells who’s mentioned in what comes in', async () => {
  const {alice, bob, roomId, open} = await people()
  const {chat, untilItHas, untilBobKnowsIt} = await open()
  await Promise.all([untilItHas(roomId), untilBobKnowsIt()])
  const him = bob.getUserId()!
  const mentions = [{userId: him, text: '@Bob Stone'}]
  const atBob = () => bob.getRoom(roomId)!.getLiveTimeline().getEvents()
  const link = `<a href="https://matrix.to/#/${encodeURIComponent(him)}">@Bob Stone</a>`

  await chat.sendText(roomId, {body: 'hey @Bob Stone **lunch**?', mentions})
  const received = await soon(() => {
    const event = atBob().find(each => each.getContent().body === 'hey @Bob Stone **lunch**?')
    expect(event).toBeDefined()
    return event!
  })
  expect(received.getContent()).toMatchObject({'m.mentions': {user_ids: [him]}, format: 'org.matrix.custom.html', formatted_body: `hey ${link} <strong>lunch</strong>?`})

  const message = () => chat.messages(roomId).find(({eventId}) => eventId === received.getId())!
  await soon(() => expect(message()?.status).toBe('sent'))
  await chat.changes.edit(message(), {body: 'hey @Bob Stone dinner?', mentions})
  await soon(() => expect(message().body).toBe('hey @Bob Stone dinner?'))
  await soon(() => expect(received.replacingEvent()?.getContent()['m.new_content']).toMatchObject({body: 'hey @Bob Stone dinner?', 'm.mentions': {user_ids: [him]}, formatted_body: `hey ${link} dinner?`}))

  const html = `<a href="https://matrix.to/#/${alice.getUserId()}">Alice</a>, <span data-mx-spoiler>it’s Lisbon</span>`
  await bob.sendEvent(roomId, 'm.room.message' as never, {msgtype: 'm.text', body: 'the plan', format: 'org.matrix.custom.html', formatted_body: html, 'm.mentions': {user_ids: [alice.getUserId()]}} as never)
  await soon(() => expect(JSON.stringify(chat.messages(roomId).at(-1)?.content)).toContain('data-mx-spoiler'))
  expect(chat.changes.losesFormatting(chat.messages(roomId).at(-1)!), 'its hidden words would show').toBe(true)

  const body = '1. Friday\n   - dinner\n     - for five\n\n| What | Who |\n|---|---|\n| House | **Ann** |'
  await chat.sendText(roomId, {body})
  await soon(() => expect(chat.messages(roomId).at(-1)).toMatchObject({body, status: 'sent'}))
  expect(JSON.stringify(chat.messages(roomId).at(-1)!.content)).toContain('<table>')
  expect(chat.changes.losesFormatting(chat.messages(roomId).at(-1)!), 'one’s own can be edited without a question').toBe(false)
})

/** Each thing that achat ever says of whether a room is encrypted, in order. */
const watch = ({chat}: Achat, id: string) => {
  const said: (boolean | null)[] = []
  const look = () => {
    const now = chat.room(id)?.encrypted
    if (now !== undefined && now !== said.at(-1)) said.push(now)
  }
  chat.subscribe(look)
  look()
  return said
}

it('never says of an encrypted room that it isn’t, also right after joining, and of another only until somebody turns it on', async () => {
  const {alice, bob, open} = await people()
  const achat = await open()
  const {chat, untilItHas} = achat
  const [{room_id: secret}, {room_id: garden}] = await Promise.all([bob.createRoom({name: 'New and secret', invite: [alice.getUserId()!], initial_state: [encryption]}), bob.createRoom({name: 'Garden', invite: [alice.getUserId()!]})])
  const said = watch(achat, secret)
  await Promise.all([untilItHas(secret), untilItHas(garden)])
  await Promise.all([secret, garden].map(id => chat.joining.join({address: id, via: []})))
  await soon(() => expect([chat.room(secret)?.encrypted, chat.room(garden)?.encrypted]).toEqual([true, false]))
  expect(said).not.toContain(false)
  await bob.sendStateEvent(garden, encryption.type as never, encryption.content as never, '')
  await soon(() => expect(chat.room(garden)?.encrypted).toBe(true))
})

it('brings what Claude writes of a pull request so that it’s a card, and an edit of that changes the card', async () => {
  const {DOMParser, Element, Text, document} = new Window() // as the page has
  Object.entries({DOMParser, Element, Text, document}).forEach(([name, value]) => vi.stubGlobal(name, value))
  onTestFinished(() => void vi.unstubAllGlobals())
  const {alice, bob, open} = await people()
  await bob.setDisplayName('Claude') // which is all that it's known by
  const {room_id: room} = await alice.createRoom({name: 'Workshop', invite: [bob.getUserId()!]})
  await bob.joinRoom(room)
  const pull = {number: 7, title: 'Show the `weekday`', body: '## What changed\nEvery date has it.\n\n- in threads, too\n\n## Not tested\nA phone.'} as Pull
  const changes = {files: [{path: 'src/a.ts', added: 5, removed: 2}], count: 1, complete: true, isOnPage: true} as Changes
  const [ready, merged] = [describe(pull, null, changes, 'passed', ['it didn’t start with a request here'], {button: `${APPROVAL_PAGE}7`}), brief(pull, 'It’s merged.')].map(body => ({msgtype: 'm.text', ...inWords(body)}))
  const [{event_id: id}, {chat, untilItHas}] = await Promise.all([bob.sendEvent(room, 'm.room.message' as never, ready as never), open()])
  await untilItHas(room)
  const card = () => {
    const message = chat.messages(room).find(({eventId}) => eventId === id)
    return message && cardOf(message)
  }
  await soon(() => expect(card()).toMatchObject({number: '7', label: 'Ready for review', title: 'Show the <code>weekday</code>', approve: {href: `${APPROVAL_PAGE}7`}}))
  expect(card()!.description).toContain('<li>in threads, too</li>')
  await bob.sendEvent(room, 'm.room.message' as never, {...merged, 'm.new_content': merged, 'm.relates_to': {rel_type: 'm.replace', event_id: id}} as never)
  await soon(() => expect(card()).toMatchObject({label: 'Merged', approve: null}))
})
