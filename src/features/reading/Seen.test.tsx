import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {messageMarksFacet} from '@/app/extensionPoints'
import {MessageList} from '@/app/MessageList'
import {Shortcuts} from '@/app/shortcuts'
import type {Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {seenFeature, whoRead} from './Seen'

const [ME, BEA] = ['@me:x', '@bea:x']
const message = (id: string, over: Partial<Message> = {}) => ({
  id, eventId: `$${id}`, roomId: '!r:x', threadId: null, senderId: ME, senderName: 'Me', mine: true, sentAt: 1000, kind: 'm.text', body: id, status: 'sent', content: {}, seenBy: [], read: false, isChanging: false, ...over,
}) as Message
const hers = {senderId: BEA, senderName: 'Bea', mine: false, read: null}
const PEOPLE = ['Ann', 'Bea', 'Cy', 'Dan', 'Eva', 'Fay', 'Gus', 'Hal'].map(name => ({id: `@${name.toLowerCase()}:x`, name, me: false, picture: null, role: null, level: 0, invited: false, banned: false}))

beforeEach(() => void vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true))
afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})
const show = async (messages: readonly Message[], personId: string | null, features: unknown = seenFeature) => {
  const chat = standIn({
    room: () => ({personId}), messages: () => messages, happenings: () => [], people: {inRoom: async () => PEOPLE}, identities: {others: () => [], of: () => null}, pictures: {url: async () => ''},
  })
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync(features as typeof seenFeature)}><MessageList roomId="!r:x" messages={messages} /><Shortcuts /></AppProvider>))
  const press = async (selector: string) => {
    await act(async () => page.querySelector<HTMLElement>(selector)!.click())
    const sheet = document.querySelector('dialog')!
    return {name: sheet.getAttribute('aria-label'), rows: [...sheet.querySelectorAll('.person-row')].map(row => [row.querySelector('.name')?.textContent, row.querySelector('.role')?.textContent ?? null]), text: sheet.textContent}
  }
  const marks = () => [...page.querySelectorAll('.message')].map(row => row.querySelector('.meta .mark')?.getAttribute('aria-label') ?? null)
  return {page, marks, press, end: () => act(async () => root.unmount())}
}

it('marks one’s own messages in a chat with one person, and shows no faces there', async () => {
  const {marks, page, end} = await show([message('1', {read: true, seenBy: [{id: BEA, at: 5}]}), message('2', hers), message('3'), message('4', {status: 'sending', eventId: null, read: null}), message('5', {isChanging: true, read: true})], BEA)
  expect(marks()).toEqual(['Read', null, 'Sent', null, null])
  expect(page.querySelector('.seen')).toBeNull()
  expect([...page.querySelectorAll<HTMLElement>('.bubble')].map(bubble => bubble.style.getPropertyValue('--marks')), 'which keeps a place in the last line').toEqual(['1', '0', '1', '0', '0'])
  await end()
})

const READ_THEN = [message('1', {read: true, seenBy: [{id: BEA, at: new Date(2020, 4, 5, 14, 3).getTime()}]}), message('2')]
it('says when they read it, once the mark is pressed', async () => {
  const {press, end} = await show(READ_THEN, BEA)
  const {name, rows} = await press('[data-id="1"] .mark-button')
  expect([name, rows]).toEqual(['Seen by', [['Bea', expect.stringMatching(/2020.*:03/)]]])
  await end()
})

it('says that nobody can tell, where it isn’t known', async () => {
  const {press, end} = await show(READ_THEN, BEA)
  const {name, rows, text} = await press('[data-id="2"] .mark-button')
  expect([name, rows]).toEqual(['Sent', []])
  expect(text).toContain('Nobody can say yet whether it was read')
  await end()
})

it('shows in a group who is where, a few faces and how many more, and no check marks', async () => {
  const all = PEOPLE.map(({id}, i) => ({id, at: i === 1 ? null : Date.now()}))
  const {page, marks, press, end} = await show([message('1', {read: null, seenBy: all.slice(0, 6)}), message('2', {...hers, seenBy: [all[6]]}), message('3', {read: null, seenBy: all})], null)
  expect(marks()).toEqual([null, null, null])
  const faces = [...page.querySelectorAll('.message')].map(row => [row.querySelectorAll('.seen .picture').length, row.querySelector('.seen')?.getAttribute('aria-label')])
  expect(faces, 'a number for one would take as much room as the face').toEqual([[6, 'Seen by Ann, Bea, Cy, Dan, Eva, Fay'], [1, 'Seen by Gus'], [5, 'Seen by Ann, Bea, Cy, Dan, Eva and 3 more']])
  expect(page.querySelectorAll('.seen')[2].textContent).toMatch(/\+3$/)
  const {rows} = await press('[data-id="3"] .seen')
  expect(rows.map(([name]) => name)).toEqual(PEOPLE.map(({name}) => name))
  expect(rows.slice(0, 2).map(([, at]) => at)).toEqual([expect.stringMatching(/^Today, /), null])
  await end()
})

it('knows by when an older message was read, from what came after it', () => {
  const [old, last, later, answer] = [message('1', {read: true}), message('2', {read: true, seenBy: [{id: '@bot:x', at: 3}, {id: BEA, at: 7}]}), message('3'), message('4', {...hers, sentAt: 9})]
  expect(whoRead(last, [old, last, later], BEA)).toEqual([{id: BEA, at: 7, isExact: true}])
  expect(whoRead(old, [old, last, later], BEA)).toEqual([{id: BEA, at: 7, isExact: false}])
  expect(whoRead(old, [old, answer], BEA), 'whoever answers has read it').toEqual([{id: BEA, at: 9, isExact: false}])
  expect(whoRead(old, [old, later], BEA), 'that’s not always known').toEqual([{id: BEA, at: null, isExact: false}])
  expect(whoRead(later, [old, last, later], BEA)).toEqual([])
})

it('lets somebody change the marks, or bring others', async () => {
  const {page, end} = await show([message('1')], BEA, [messageMarksFacet.of({id: 'star', mark: () => ({icon: '★', label: 'A star'})}), messageMarksFacet.of({id: 'odd', mark: () => ({icon: 'x', label: 'X'}), action: 'not-there'})])
  expect([...page.querySelectorAll('.meta .mark')].map(mark => [mark.textContent, mark.getAttribute('aria-label')])).toEqual([['★', 'A star'], ['x', 'X']])
  expect(page.querySelector('.mark-button'), 'which would do nothing').toBeNull()
  await end()
})
