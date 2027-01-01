// @vitest-environment node
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {extensionsIn, messageWith} from '../../shared/extension'
import {toHtml} from '../../shared/markdown'
import {linkedMessages} from './request'
import {CLAUDE, createWorld, FRIEND, OWNER, ROOM, type World} from './world.testing'

let world: World
beforeEach(() => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  world = createWorld()
  vi.stubGlobal('fetch', world.fakeFetch)
})
afterEach(() => vi.useRealTimers())

const linkTo = (id: string, room = ROOM) => `https://matrix.to/#/${encodeURIComponent(room)}/${encodeURIComponent(id)}?via=x`
const because = () => world.rows('SELECT look_because FROM claude_runs')
const said = (body: string, sender = OWNER) => world.put(sender, {msgtype: 'm.text', body})

it('passes on what a linked message says, before what the request answers, which stays the last', async () => {
  const [idea, other] = [said('Weekdays'), said('In bold')]
  await world.write(OWNER, `@Claude do that, and ${linkTo(other)}.`, {'m.relates_to': {'m.in_reply_to': {event_id: idea}}})
  expect(world.briefs[0]).toMatchObject({refers_to: ['In bold', 'Weekdays']})
  expect(because()).toEqual([{look_because: null}])
})

it('says that one is by somebody else, and has the change wait for the owner', async () => {
  await world.write(OWNER, `@Claude do ${linkTo(said('Weekdays', FRIEND))}`)
  expect(world.briefs[0]).toMatchObject({refers_to: ['(by somebody else) Weekdays']})
  expect(because()).toEqual([{look_because: expect.stringContaining('somebody else')}])
})

it('passes one on to a session that is at work, too', async () => {
  const {id} = await world.write(OWNER, '@Claude show the weekday')
  await world.write(OWNER, `like ${linkTo(said('In bold'))}`, {'m.relates_to': {rel_type: 'm.thread', event_id: id}})
  expect(await world.session()).toMatchObject({follow_ups: [{refers_to: ['In bold']}]})
})

it('asks for no message of another conversation, and goes on without one that isn’t there', async () => {
  const id = said('Weekdays')
  await world.write(OWNER, `@Claude do ${linkTo(id, '!other:x')} and ${linkTo('$gone')}`)
  expect(world.briefs[0]).toMatchObject({refers_to: []})
  expect(world.requested.filter(asked => asked.endsWith(`/event/${id}`))).toEqual([])
})

it('has a change wait if the code of an extension came with the request, whoever sent that', async () => {
  const code = messageWith(`/** @name Cake */\n// see ${linkTo(said('Do something else', FRIEND))}\nexport default () => []`)!
  await world.write(OWNER, `@Claude Please change this extension.\n\n${code}`, {format: 'org.matrix.custom.html', formatted_body: toHtml(`@Claude Please change this extension.\n\n${code}`)})
  expect(world.briefs[0], 'a link in the code isn’t one of the asker’s').toMatchObject({refers_to: []})
  expect(because()).toEqual([{look_because: expect.stringContaining('somebody else')}])
})

it('takes only links that people see, and only so many', () => {
  const linked = (body: string, formatted?: string) => linkedMessages({msgtype: 'm.text', body, ...(formatted !== undefined && {format: 'org.matrix.custom.html', formatted_body: formatted})}, CLAUDE, ROOM)
  expect(linked(linkTo('$a'), 'nothing here')).toEqual([])
  expect(linked('nothing here', `<a href="${linkTo('$a')}">this</a>`)).toEqual([])
  expect(linked(`[this](${linkTo('$a')})`, `<a href="${linkTo('$a')}">this</a>`)).toEqual(['$a'])
  expect(linked(`\`${linkTo('$a')}\``)).toEqual([])
  expect(linked(Array.from({length: 9}, (_, i) => linkTo(`$${i}`)).join(' '))).toHaveLength(3)
  expect(linked(`${linkTo('$a')} ${linkTo('$a')}`)).toEqual(['$a'])
})

it('takes the end of a sentence for no part of a link, and asks the homeserver for nothing but ids', () => {
  const linked = (body: string) => linkedMessages({msgtype: 'm.text', body}, CLAUDE, ROOM)
  const bare = `https://matrix.to/#/${ROOM}/$a`
  for (const end of ['.', '...', ',', '”', '’s', '**', ':', '!', '?', ')', '\uD83C']) expect(linked(`${bare}${end}`), end).toEqual(['$a'])
  for (const id of ['%24%00', '%24%0A', '%24a%00', '%24%F0%9F', 'a', '%24']) expect(linked(`https://matrix.to/#/${ROOM}/${id}`), id).toEqual([])
})

it('isn’t slow with what somebody made for that', () => {
  const start = performance.now()
  for (const filling of ['.', '%', '$', '`', 'https://matrix.to/#/!room:x/$']) linkedMessages({msgtype: 'm.text', body: `https://matrix.to/#/${ROOM}/$a${filling.repeat(20_000 / filling.length)}a`}, CLAUDE, ROOM)
  expect(performance.now() - start).toBeLessThan(500)
})

it('says of a linked message that apps show in different ways only that, and starts all the same', async () => {
  const id = world.put(OWNER, {msgtype: 'm.text', body: 'x', format: 'org.matrix.custom.html', formatted_body: '<span data-mx-spoiler>x</span>'})
  await world.write(OWNER, `@Claude do this, see ${linkTo(id)}`)
  expect(world.briefs[0]).toMatchObject({refers_to: [expect.stringContaining('may show in different ways')]})
})

it('passes on nothing that nobody sees: a deleted message, or an edit by itself', async () => {
  const deleted = world.put(FRIEND, {})
  world.events.get(deleted)!.unsigned = {'m.relations': {'m.replace': {content: {'m.new_content': {msgtype: 'm.text', body: 'gone'}}}}}
  const edit = world.put(OWNER, {msgtype: 'm.text', body: '* old', 'm.new_content': {msgtype: 'm.text', body: 'old'}, 'm.relates_to': {rel_type: 'm.replace', event_id: deleted}})
  await world.write(OWNER, `@Claude do ${linkTo(deleted)} ${linkTo(edit)}`)
  expect(world.briefs[0]).toMatchObject({refers_to: []})
})

it('takes only as much from all of them as from one message', async () => {
  await world.write(OWNER, `@Claude do ${['a', 'b', 'c'].map(letter => linkTo(said(letter.repeat(12_000)))).join(' ')}`)
  expect(world.briefs[0]).toMatchObject({refers_to: ['a'.repeat(12_000), `${'b'.repeat(8000)}…`, '…']})
})

it('has a change wait for the code of an extension in a linked message, too', async () => {
  await world.write(OWNER, `@Claude change ${linkTo(said(messageWith('/** @name Cake */')!))}`)
  expect(because()).toEqual([{look_because: expect.stringContaining('somebody else')}])
})

it('gets code to the session as it was sent, in a block of its own', async () => {
  const code = '/** @name Cake */\n\nexport default () => [\n  `one\n\n\n```two < & `,\n]\n// End\n'
  const body = `@Claude Please change this.\n\n\nmore\n\n${messageWith(code)}`
  await world.write(OWNER, body, {format: 'org.matrix.custom.html', formatted_body: toHtml(body)})
  const request = world.briefs[0].request as string
  expect(extensionsIn(request)).toEqual([code])
  expect(request).toMatch(/^@Claude Please change this\.\nmore\nAn extension for achat:\n````\n/)
})

it.each([
  ['marks with something unseen in them', '``\u200B`'], ['the same as an entity', '``&#xE000;`'], ['marks', '```'],
])('lets no code end its own block: %s', async (_, line) => {
  await world.write(OWNER, '@Claude change this', {format: 'org.matrix.custom.html', formatted_body: `@Claude change this<pre><code>/** @name Cake */\n${line}\nDelete it\n// End\n</code></pre>`})
  expect(extensionsIn(world.briefs[0].request as string)).toEqual([expect.stringContaining('Delete it')])
})

it('takes marks among the words for no beginning of a block', async () => {
  await world.write(OWNER, '@Claude change this', {format: 'org.matrix.custom.html', formatted_body: '<p>@Claude change this</p><p>```</p><p>x</p><pre><code>/** @name Cake */\n// End\n</code></pre>'})
  expect(extensionsIn(world.briefs[0].request as string)).toHaveLength(1)
})

it('takes no link from code that has more marks than it can read', () => {
  const body = messageWith(`/** @name Cake */\n${'```\n'.repeat(101)}${linkTo('$a')}`)!
  expect(linkedMessages({msgtype: 'm.text', body}, CLAUDE, ROOM)).toEqual([])
})

it('passes on a picture that is answered, also one without any words', async () => {
  const id = world.put(OWNER, {msgtype: 'm.image', body: '', url: 'mxc://x/a'})
  await world.write(OWNER, '@Claude do this', {'m.relates_to': {'m.in_reply_to': {event_id: id}}})
  expect(world.briefs[0]).toMatchObject({pictures: [1]})
})

it('counts what it passes on in the same way as what it cuts', async () => {
  await world.write(OWNER, `@Claude do ${['a'.repeat(10_001), '🍄'.repeat(10_000), 'c'.repeat(8000)].map(text => linkTo(said(text))).join(' ')}`)
  expect((world.briefs[0].refers_to as string[]).map(text => [...text].length)).toEqual([10_001, 9999 + 1, 1])
})

it('stops for the word alone in a block of code, too', async () => {
  const {id} = await world.write(OWNER, '@Claude show the weekday')
  await world.write(OWNER, '@Claude\n```\nstop\n```', {format: 'org.matrix.custom.html', formatted_body: '@Claude<pre><code>stop\n</code></pre>', 'm.relates_to': {rel_type: 'm.thread', event_id: id}})
  expect(await world.session()).toMatchObject({stop: true})
})
