// @vitest-environment node
import fc from 'fast-check'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {messageWith} from '../../shared/extension'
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

it('passes on what a linked message says, after what the request answers', async () => {
  const [idea, other] = [said('Weekdays'), said('In bold')]
  await world.write(OWNER, `@Claude do that, and ${linkTo(other)}.`, {'m.relates_to': {'m.in_reply_to': {event_id: idea}}})
  expect(world.briefs[0]).toMatchObject({refers_to: ['Weekdays', 'In bold']})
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
  expect(linked(Array.from({length: 9}, (_, i) => linkTo(`$${i}`)).join(' '))).toHaveLength(5)
  expect(linked(`${linkTo('$a')} ${linkTo('$a')}`)).toEqual(['$a'])
})

it('finds only ids of messages, whatever is written', () => fc.assert(fc.property(
  fc.array(fc.oneof(fc.constantFrom('https://matrix.to/#/', ROOM, encodeURIComponent(ROOM), '/', '$a', '%24b', '%', '%2F', '%20', '%0A', '..', '?via=x', ' ', '\n', '`', ')', '@Claude'), fc.string({maxLength: 5})), {maxLength: 14}).map(parts => parts.join('')), body => {
    for (const formatted of [undefined, toHtml(body) ?? undefined]) {
      const ids = linkedMessages({msgtype: 'm.text', body, ...(formatted && {format: 'org.matrix.custom.html', formatted_body: formatted})}, CLAUDE, ROOM)
      expect(ids.every(id => /^\$\S+$/.test(id)), JSON.stringify(ids)).toBe(true)
      if (!body.includes('https://matrix.to/#/')) expect(ids).toEqual([])
    }
  }), {numRuns: 500}))
