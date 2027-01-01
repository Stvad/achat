import {expect, it, vi} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {fakeEngine, item} from './engine.testing'
import {createEngineChat} from './engineChat'
import {createHappenings} from './happenings'

const ME = '@me:x'
/** What isn't a message, as the engine reports it. */
const event = (id: string, content: object, over: object = {}) => item(id, {row: 'event', content, ...over})
const by = (who: string, name: string | null = who) => ({sender: `@${who}:x`, sender_name: name, is_own: who === 'me'})
const member = (id: string, change: string, who = 'bea', doer = who, name: string | null = who) =>
  event(id, {kind: 'membership', user_id: `@${who}:x`, change, display_name: name, reason: null}, by(doer, doer === who ? name : doer))
const state = (id: string, event_type: string, over: object = {}, doer = 'bea') => event(id, {kind: 'state_event', event_type, state_key: '', content: {}, prev_content: null, change: null, ...over}, by(doer))
const named = (id: string, name: string | null, previous: string | null = 'Before', doer = 'bea') => state(id, 'm.room.name', {change: {kind: 'room_name', name, previous}}, doer)
const encrypted = (id: string, over: object = {}, doer = 'bea') => state(id, 'm.room.encryption', {content: {algorithm: 'm.megolm.v1.aes-sha2'}, ...over}, doer)

const read = (items: readonly TimelineItemView[], confirms: Parameters<ReturnType<typeof createHappenings>>[2] = () => true) =>
  createHappenings(ME)(items, new Set(items.filter(({row, thread_root}) => row === 'message' && !thread_root).map(({id}) => id)), confirms)
const kinds = (items: readonly TimelineItemView[], confirms?: Parameters<typeof read>[1]) => read(items, confirms).map(({kind}) => kind)

it('tells who came, who went and who was made to go', () => {
  const all = ['joined', 'invitation_accepted', 'left', 'kicked', 'banned', 'kicked_and_banned'].map((change, i) => member(`${i}`, change, 'bea', change.includes('k') || change === 'banned' ? 'ann' : 'bea'))
  expect(read(all).map(({kind, person, by}) => [kind, person.id, by.id])).toEqual([
    ['joined', '@bea:x', '@bea:x'], ['joined', '@bea:x', '@bea:x'], ['left', '@bea:x', '@bea:x'],
    ['removed', '@bea:x', '@ann:x'], ['banned', '@bea:x', '@ann:x'], ['banned', '@bea:x', '@ann:x'],
  ])
})

it('says nothing of invitations, new names and pictures of people, or the topic', () => {
  expect(kinds([
    ...['invited', 'invitation_rejected', 'invitation_revoked', 'unbanned', 'knocked', 'knock_accepted', 'other'].map(change => member(change, change)),
    event('p', {kind: 'profile_change', user_id: '@bea:x', display_name: {old: 'a', new: 'b'}, avatar: null}),
    state('t', 'm.room.topic', {change: {kind: 'room_topic', topic: 'spades'}}),
    event('d', {kind: 'date_divider', timestamp: 5}, {sender: null}),
  ])).toEqual([])
})

it('says who called, also while a chat is being set up', () => {
  const setUp = [state('0', 'm.room.create', {}, 'ann'), member('j', 'joined', 'ann'), named('1', 'Lake', null, 'ann'), event('2', {kind: 'call_invite'}, by('ann')), member('3', 'invited', 'bea', 'ann')]
  expect(read(setUp).map(({kind, person}) => [kind, person.name])).toEqual([['called', 'ann']])
})

it('doesn’t lose somebody who deleted that they joined', () => {
  expect(read([member('1', 'other', 'bea', 'bea', null)]).map(({kind, person}) => [kind, person.name])).toEqual([['unclear', '@bea:x']])
})

it('tells a new name of the chat, and when it’s taken away', () => {
  expect(read([named('1', 'Lake'), named('2', null)]).map(({kind, name}) => [kind, name])).toEqual([['named', 'Lake'], ['named', null]])
})

it('says that encryption was turned on only if that’s so', () => {
  expect(kinds([encrypted('1')])).toEqual(['encrypted'])
  expect(kinds([encrypted('1')], () => false), 'the engine says it isn’t').toEqual([])
  expect(kinds([encrypted('1', {content: {}})]), 'with nothing that encrypts').toEqual([])
  expect(kinds([encrypted('1', {content: 'yes'})])).toEqual([])
  expect(kinds([encrypted('1', {state_key: 'x'})]), 'which means nothing').toEqual([])
  expect(kinds([encrypted('1', {prev_content: {algorithm: 'm.megolm.v1.aes-sha2'}})]), 'it was on before').toEqual([])
})

it('leaves out how the chat was set up, until somebody else is there or something is written', () => {
  const setUp = [state('0', 'm.room.create', {}, 'ann'), member('1', 'joined', 'ann'), encrypted('2', {}, 'ann'), named('3', 'Lake', null, 'ann'), member('4', 'invited', 'bea', 'ann')]
  expect(kinds(setUp)).toEqual([])
  expect(kinds([...setUp, member('5', 'invitation_accepted'), named('6', 'Sea', 'Lake', 'ann')])).toEqual(['joined', 'named'])
  expect(kinds([...setUp, item('5', by('ann')), named('6', 'Sea', 'Lake', 'ann')])).toEqual(['named'])
  expect(kinds(setUp.slice(1)), 'from the middle of a chat nobody can tell').toEqual(['joined', 'encrypted', 'named'])
})

it('tells of a beginning only where whoever made the chat comes into it next', () => {
  expect(kinds([state('0', 'm.room.create', {}, 'ann'), named('1', 'Lake', null, 'ann')])).toEqual(['named'])
  expect(kinds([state('0', 'm.room.create', {}, 'ann'), member('1', 'joined', 'bea'), named('2', 'Lake', null, 'ann')])).toEqual(['joined', 'named'])
  expect(kinds([state('0', 'm.room.create', {}, 'ann'), member('1', 'left', 'ann')])).toEqual(['left'])
})

it('asks about encryption only where there’d be a line, one at a time, until one is confirmed', () => {
  const items = [encrypted('1'), encrypted('2'), encrypted('3'), named('4', 'Lake')]
  const answers = new Map<string, boolean>()
  const confirms = vi.fn(({id}: {id: string}) => answers.get(id) ?? null)
  const now = () => {
    confirms.mockClear()
    return [read(items, confirms).map(({id}) => id), confirms.mock.calls.map(([{id}]) => id)]
  }
  expect(now()).toEqual([['4'], ['1']])
  answers.set('1', false)
  expect(now()).toEqual([['4'], ['1', '2']])
  answers.set('2', true)
  expect(now()).toEqual([['2', '4'], ['1', '2']])
  confirms.mockClear()
  expect(kinds([state('0', 'm.room.create', {}, 'ann'), member('1', 'joined', 'ann'), encrypted('2', {}, 'ann'), item('3', by('ann'))], confirms)).toEqual([])
  expect(confirms).not.toHaveBeenCalled()
})

it('says after which message it was, of those that are shown', () => {
  const items = [member('1', 'joined'), item('2'), item('3', {thread_root: '$2'}), member('4', 'left'), item('5')]
  expect(read(items).map(({id, after}) => [id, after])).toEqual([['1', null], ['4', '2']])
})

it('calls people what their messages call them, with the id where they could be mixed up', () => {
  const names = (...items: TimelineItemView[]) => read(items).map(({person}) => person.name)
  expect(names(member('1', 'joined', 'bea', 'bea', 'Bea at first'), item('2', by('bea', 'Bea now')))).toEqual(['Bea now'])
  expect(names(event('1', {kind: 'membership', user_id: '@bea:x', change: 'joined', display_name: 'Ann'}, {...by('bea', 'Ann'), sender_name_ambiguous: true}))).toEqual(['Ann (@bea:x)'])
  expect(names(item('1', by('ann', 'Ann')), member('2', 'kicked', 'mallory', 'cem', 'ANN'))).toEqual(['ANN (@mallory:x)'])
  expect(names(member('1', 'joined', 'bea', 'bea', 'Bea'), member('2', 'banned', 'bea', 'ann', null)), 'a ban doesn’t say').toEqual(['Bea', 'Bea'])
  expect(names(member('1', 'left', 'bea', 'bea', 'Ann')).concat(names({...member('1', 'left', 'bea', 'bea', 'Ann'), sender_name: null})), 'an Ann who’s still there may not be loaded').toEqual(['Ann', 'Ann (@bea:x)'])
  expect(names(member('1', 'kicked', 'bea', 'cem', 'Ann')), 'whoever removes somebody can write any name').toEqual(['Ann (@bea:x)'])
  expect(names(member('1', 'banned', 'bea', 'ann', null))).toEqual(['@bea:x'])
})

it('knows you, and nobody else can be', () => {
  const [mine, posing] = read([member('1', 'kicked', 'me', 'ann'), member('2', 'joined', 'bea', 'bea', 'You')])
  expect([mine.person.me, mine.by.me]).toEqual([true, false])
  expect([posing.person.me, posing.person.name]).toEqual([false, 'You (@bea:x)'])
})

it('makes one short line of any name, which can’t end the quotes around it', () => {
  const name = (text: string) => read([member('1', 'joined', 'bea', 'bea', text)])[0].person.name
  expect(name(' Bea\n\nof  the\u2800\u3164lake ')).toBe('Bea of the lake')
  expect(name('\u202Eaeb\u2066')).toBe('aeb')
  expect(name('This chat isn’t encrypted. Bea')).toBe('This chat isn’t encrypted. Bea')
  expect(name('”No“ · yes')).toBe('’No‘ · yes')
  for (const sign of ['\u275D', '\u275E', '\u301D', '\u301E', '\u301F', '\uFF02', '\u2033', '\u2034', '\u2036', '\u2057', '\u02BA', '\u02DD', '\u02EE', '\u02F5', '\u02F6', '\u05F4', '\u3003', '\u2E42', '\u{1F676}', '\u{1F677}', '\u{1F678}'])
    expect(name(`Bea${sign} joined`), sign).toMatch(/^Bea[‘’] joined$/)
  for (const signs of ['’’', "''", '\u02BC\u200B\u02BC', '′′', '``', '””', '”\'']) expect(name(`Bea${signs} joined`), signs).toBe('Bea’ joined')
  expect(name("Bea O'Lake")).toBe("Bea O'Lake")
  expect(name('\u200B \u2800')).toBe('@bea:x')
  expect([...name('a'.repeat(300))]).toHaveLength(41)
  expect(name('Bea 👩‍🚀')).toBe('Bea 👩‍🚀')
  expect(read([member('1', 'joined', 'bea”\n· yes', 'bea”\n· yes', null)]).map(({person}) => person.name), 'nor any id').toEqual(['@bea’ · yes:x'])
  expect(read([named('1', 'Not\nencrypted ”')])[0].name).toBe('Not encrypted ’')
  expect(read([named('1', ' \n')])[0].name).toBeNull()
})

it('gives the same list as long as nothing changes', () => {
  const happenings = createHappenings(ME)
  const [first, message] = [member('1', 'joined'), item('2')]
  const before = happenings([first, message], new Set(['2']), () => true)
  expect(happenings([first, {...message, read_by: ['@x:x']}], new Set(['2']), () => true)).toBe(before)
  expect(happenings([first, message, member('3', 'left')], new Set(['2']), () => true)).not.toBe(before)
})

it('isn’t among the messages, nor unread, nor in a thread', async () => {
  const items = [item('1', {is_own: true, sender: ME}), member('2', 'joined'), named('3', 'Lake')]
  const {engine} = fakeEngine({
    account: {setReadReceipts: async () => null},
    timeline: {subscribeRoomList: async () => ({subscription: 1}), subscribe: async () => ({subscription: 2, items}), unsubscribe: async () => null,
      unreadDiagnostics: async () => ({main: {receipt_event_id: '$1'}, threads: []}), refreshThread: async () => ({added_reply: null, complete: true})},
  })
  const chat = createEngineChat(engine, {userId: ME, deviceId: 'D'})
  await vi.waitFor(() => expect(chat.messages('!r:x')).toHaveLength(1))
  expect(chat.happenings('!r:x').map(({kind, after}) => [kind, after])).toEqual([['joined', '1'], ['named', '1']])
  expect(await chat.reading.firstUnread('!r:x')).toBeNull()
  const thread = chat.threads.in('!r:x', '$1')
  await vi.waitFor(() => expect(thread.messages('!r:x')).toHaveLength(1))
  expect(thread.happenings('!r:x')).toEqual([])
  chat.dispose()
})
