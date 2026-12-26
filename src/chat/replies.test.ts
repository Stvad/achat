import {expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {toMessage} from './message'
import {createReplies} from './replies'

const reply = item('a', {in_reply_to: {event_id: '$q'}})
const setUp = ({source = {sender: '@b:x', content: {body: 'coming?'}} as object, encrypted = true, state = 'Verified' as unknown, encryptedRoom = true, others = [] as object[], answer = reply} = {}) => {
  const eventSource = vi.fn(async () => ({source: JSON.stringify(source), encrypted, encryption: encrypted ? JSON.stringify({verification_state_now: state}) : null}))
  const people = [{user_id: '@b:x', display_name: 'Bea'}, ...others]
  const {engine} = fakeEngine({timeline: {eventSource}, members: {list: async () => people}})
  const {api, quoteIn} = createReplies({engine, changed: async () => {}} as unknown as ChatCore, {isEncrypted: () => encryptedRoom, isLoaded: () => false, read: (roomId, item) => toMessage(item, roomId, '@me:x')})
  const quote = (loaded: ReturnType<typeof item>[] = [], roomId = '!r:x') => quoteIn(roomId, answer, new Map(loaded.map(i => [i.event_id, i])))
  return {quote, load: () => api.load({roomId: '!r:x', replyTo: quote()} as never)}
}

it('quotes a loaded original as it is now, with its own warning', () => {
  const {quote} = setUp()
  const original = (over: object) => [item('q', {content: {kind: 'message', msgtype: 'text', body: 'coming?'}, ...over})]
  expect(quote(original({}))).toEqual({id: '$q', state: 'known', senderName: 'Bea', text: 'coming?', trustIssue: null})
  expect(quote(original({shield: {code: 'sent_in_clear', critical: true}}))?.trustIssue?.level).toBe('warning')
  expect(quote(original({content: {kind: 'redacted'}}))).toMatchObject({state: 'gone', text: ''})
})

it('says nothing about an original until it has been looked up', async () => {
  const {quote, load} = setUp()
  expect(quote()).toMatchObject({state: 'unknown', senderName: null, text: ''})
  await load()
  expect(quote()).toEqual({id: '$q', state: 'known', senderName: 'Bea', text: 'coming?', trustIssue: null})
  expect(quote([], '!other:x')?.state, 'nothing from one room may show up in another').toBe('unknown')
})

it.each([
  ['wasn’t encrypted', {encrypted: false}, 'Not encrypted'],
  ['came from a device its sender hasn’t signed', {state: {Unverified: 'UnsignedDevice'}}, 'Sent from a device its owner hasn’t verified'],
  ['came from an unknown device', {state: {Unverified: {None: 'MissingDevice'}}}, 'Sent from an unknown or deleted device'],
  ['can’t be checked', {state: {Unverified: 'SomethingNew'}}, 'Couldn’t check who sent this'],
])('warns when an original that isn’t loaded %s', async (_, how, warning) => {
  const {quote, load} = setUp(how)
  await load()
  expect(quote()?.trustIssue).toEqual({text: warning, level: 'warning'})
})

it('warns about nothing in a room where nothing is encrypted', async () => {
  const {quote, load} = setUp({encrypted: false, encryptedRoom: false})
  await load()
  expect(quote()).toMatchObject({state: 'known', trustIssue: null})
})

it('doesn’t quote the coordinates of a place that isn’t loaded', async () => {
  const {quote, load} = setUp({source: {sender: '@b:x', content: {msgtype: 'm.location', body: 'Location was shared at geo:1,2'}}})
  await load()
  expect(quote()?.text).toBe('Location')
  const live = setUp({source: {type: 'org.matrix.msc3672.beacon_info', sender: '@b:x', content: {live: true}}})
  await live.load()
  expect(live.quote()).toMatchObject({state: 'known', text: 'Live location'})
})

it('leaves out what the original answered itself, and copes with deleted or odd ones', async () => {
  const inReply = setUp({source: {sender: '@b:x', content: {body: '> <@c:x> one\n> two\n\n> mine', 'm.relates_to': {'m.in_reply_to': {}}}}})
  await inReply.load()
  expect(inReply.quote()?.text).toBe('> mine')
  for (const content of [{}, null, {body: 3}]) {
    const odd = setUp({source: {sender: '@b:x', content}})
    await odd.load()
    expect(odd.quote()?.state).toBe('gone')
  }
})

it('says whose words they are when two people have one name', async () => {
  for (const display_name of ['Bea', ' bea\u200B']) {
    const {quote, load} = setUp({others: [{user_id: '@fake:x', display_name}]})
    await load()
    expect(quote()?.senderName).toBe('Bea (@b:x)')
  }
})

it('quotes what a thread is about, on what’s said in it and not on the message itself', () => {
  const {quote} = setUp({answer: item('a', {thread_root: '$q'})})
  expect(quote([item('q')])).toMatchObject({id: '$q', text: 'q'})
  expect(setUp({answer: item('q', {thread_root: '$q'})}).quote()).toBeNull()
})

it('looks again each time a quote is shown, because the original may have been deleted', async () => {
  const source: {sender: string; content: object} = {sender: '@b:x', content: {body: 'coming?'}}
  const {quote, load} = setUp({source})
  await load()
  source.content = {}
  await load()
  expect(quote()).toMatchObject({state: 'gone', text: ''})
})
