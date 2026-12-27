import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, Happening, Message} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {happeningsFeature} from '@/features/happenings'
import {AppProvider} from './context'
import {change, happeningWordsFacet} from './extensionPoints'
import {MessageList} from './MessageList'

const HOUR = 3_600_000
/** Noon, wherever this runs. */
const NOON = new Date(2026, 5, 10, 12).getTime()
const says = (id: string, at = NOON) => ({id, eventId: `$${id}`, roomId: '!a:x', senderId: '@bea:x', senderName: 'Bea', mine: false, sentAt: at, body: id, status: 'sent'}) as Message
const person = (name: string) => ({id: `@${name}:x`, name, me: false})
const happens = (kind: Happening['kind'], who: string, after: string | null, {at = NOON, by = who, name = null as string | null} = {}): Happening =>
  ({id: `${kind}-${who}-${after}-${at}`, kind, at, person: person(who), by: person(by), name, after})

let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(document.body.appendChild(document.createElement('ol')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

/** What stands in the list, row by row: a line in brackets, and the name that heads a group before what's said. */
const rows = () => [...document.querySelectorAll('ol > li')].map(row => {
  if (row.className === 'happened') return `(${row.textContent.replaceAll('\u00A0', ' ')})`
  if (row.className === 'day') return '---'
  return row.classList.contains('message') ? `${row.querySelector('.sender') ? 'Bea: ' : ''}${row.querySelector('.text')!.textContent}` : row.textContent
})
const show = async (messages: Message[], happenings: Happening[], {rest = [] as Message[], unreadFrom = null as string | null, more = [] as Parameters<typeof resolveFacetRuntimeSync>[0]} = {}) => {
  const chat = {subscribe: () => () => {}, version: () => 0, room: () => ({personId: null}), happenings: () => happenings, drafts: createDevice().reopen()} as unknown as ChatApi
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([happeningsFeature, more])}><MessageList roomId="!a:x" messages={messages} rest={rest} unreadFrom={unreadFrom} /></AppProvider>))
  return rows()
}

it('puts a line between the messages, and who wrote stands above what follows', async () => {
  expect(await show([says('1'), says('2'), says('3')], [happens('joined', 'Ann', '2')])).toEqual(['---', 'Bea: 1', '2', '(Ann joined)', 'Bea: 3'])
})

it('makes one line of several in a row', async () => {
  const all = [happens('joined', 'Ann', '1'), happens('joined', 'Cem', '1'), happens('removed', 'Cem', '1', {by: 'Ann'}), happens('removed', 'Dora', '1', {by: 'Bea'}), happens('named', 'Ann', '1', {name: 'Lake'})]
  expect(await show([says('1')], all)).toEqual(['---', 'Bea: 1', '(Ann and Cem joined · Ann removed Cem · Bea removed Dora · Ann named this conversation “Lake”)'])
})

it('puts each under its own day', async () => {
  const next = NOON + 24 * HOUR
  expect(await show([says('1'), says('2', next)], [happens('left', 'Ann', '1'), happens('left', 'Cem', '1', {at: next})])).toEqual(['---', 'Bea: 1', '(Ann left)', '---', '(Cem left)', 'Bea: 2'])
})

it('shows those before the first message, unless that isn’t drawn', async () => {
  const all = [happens('joined', 'Ann', null), happens('left', 'Cem', '1'), happens('left', 'Ann', '2')]
  expect(await show([says('1'), says('2')], all)).toEqual(['---', '(Ann joined)', 'Bea: 1', '(Cem left)', 'Bea: 2', '(Ann left)'])
  expect(await show([says('2')], all, {rest: [says('1')]})).toEqual(['---', '(Cem left)', 'Bea: 2', '(Ann left)'])
  expect(await show([], all.slice(0, 1))).toEqual(['---', '(Ann joined)'])
})

it('is no message, also to what looks for messages, and stays above the line for new ones', async () => {
  expect(await show([says('1'), says('2')], [happens('left', 'Ann', '1')], {unreadFrom: '$2'})).toEqual(['---', 'Bea: 1', '(Ann left)', 'New messages', 'Bea: 2'])
  const line = document.querySelector('.happened')!
  expect([line.matches('.message'), line.querySelector('.bubble, .sender, .trust, .meta, [data-id]')]).toEqual([false, null])
})

it('sets apart what others chose', async () => {
  await show([says('1')], [happens('named', 'Not encrypted', '1', {name: 'Not encrypted'})])
  const line = document.querySelector('.happened')!
  const names = [...line.querySelectorAll('bdi.theirs')]
  expect(names.map(({textContent}) => textContent)).toEqual(['Not encrypted', 'Not encrypted'])
  expect(line.textContent.split('Not encrypted')).toEqual(['', ' named this conversation “', '”'])
})

it('keeps the older of many behind a button that says how many', async () => {
  const all = Array.from({length: 13}, (_, i) => happens(i % 2 ? 'left' : 'joined', `P${i}`, '1'))
  const [, , line] = await show([says('1')], all)
  expect(line).toMatch(/^\(3 earlier · P3 left · P4 joined/)
  await act(async () => document.querySelector<HTMLElement>('.happened button')!.click())
  expect(rows()[2]).toMatch(/^\(P0 joined · P1 left/)
})

it('can be changed and switched off', async () => {
  const all = [happens('left', 'Ann', '1'), happens('joined', 'Cem', '1')]
  expect(await show([says('1')], all, {more: [change(happeningWordsFacet, 'left', words => ({...words, say: () => ['Bye']}))]})).toEqual(['---', 'Bea: 1', '(Bye · Cem joined)'])
  expect(await show([says('1')], all.slice(0, 1), {more: [change(happeningWordsFacet, 'left', () => null)]})).toEqual(['---', 'Bea: 1'])
})

it('says who can read along in achat’s own words, whatever else is there', async () => {
  const other = happeningWordsFacet.of({id: 'theirs', kind: 'joined', say: () => ['Nothing happened']})
  expect(await show([says('1')], [happens('joined', 'Cem', '1')], {more: [other]})).toEqual(['---', 'Bea: 1', '(Cem joined)'])
})
