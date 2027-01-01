import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, onTestFinished, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {threadHref} from '@/app/route'
import type {Message, ThreadPage} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {threadsFeature} from '.'
import {ThreadList} from './ThreadList'

const ROOM = '!r:x'
const runtime = resolveFacetRuntimeSync(threadsFeature)

afterEach(() => vi.unstubAllGlobals())

const start = (id: string, lastAt: number) => ({
  roomId: ROOM, eventId: id, senderName: `By ${id}`, trustIssue: null, kind: 'm.text', body: id, content: {},
  thread: {replies: 1, lastAt, unread: 0, mayBeFewer: false, failed: false, people: [], last: null},
}) as unknown as Message

/** The names in the list, and how often the server was asked for more. `pages` are its answers, null for one that fails. */
const open = async (pages: (Message[] | null | 'never')[], news: Record<string, number>, drafts: string[] = []) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const further = vi.fn()
  const left = [...pages]
  const next = async (): Promise<ThreadPage> => {
    const threads = left.shift()
    if (threads === 'never') return new Promise(() => {})
    if (!threads) throw new Error('busy')
    return {threads, more: left.length ? () => { further(); return next() } : null}
  }
  const first = vi.fn(next)
  const kept = createDevice().reopen()
  drafts.forEach(id => kept.save('text', `${ROOM} ${id}`, {text: 'half'}))
  let version = 0
  const listeners = new Set<() => void>()
  const chat = standIn({
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, version: () => version, messages: () => [], drafts: kept,
    threads: {here: null, list: first, unread: (_: string, id?: string) => (id === undefined ? Object.keys(news).length : Number(id in news)), news: () => Object.entries(news).map(([threadId, at]) => ({threadId, at, notifying: 0}))},
  })
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  onTestFinished(() => act(async () => root.unmount()))
  const names = () => [...page.querySelectorAll('.thread-sender')].map(({textContent}) => textContent)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><ThreadList roomId={ROOM} /></AppProvider>))
  const hear = (id: string, at: number) => act(async () => {
    news[id] = at
    version++
    listeners.forEach(listener => listener())
  })
  return {page, names, further, first, hear}
}

it('gets older threads until each with something new is there, and no further', async () => {
  const {names, further} = await open([[start('$new', 9)], [start('$older', 8)], [start('$old', 5)], [start('$oldest', 1)]], {$new: 9, $old: 5})
  await vi.waitFor(() => expect(names()).toEqual(['By $new', 'By $older', 'By $old']))
  expect(further).toHaveBeenCalledTimes(2)
})

it('asks for no older ones by itself if nothing is missing', async () => {
  const {names, further} = await open([[start('$new', 9)], [start('$old', 5)]], {$new: 9})
  expect([names(), further.mock.calls.length]).toEqual([['By $new'], 0])
})

it('says what’s half written in a thread that the server doesn’t list', async () => {
  const {page} = await open([[start('$new', 9)]], {}, ['$half'])
  await vi.waitFor(() => expect(page.textContent).toContain('Draft: half'))
  expect([...page.querySelectorAll('a')].find(({textContent}) => textContent.includes('Draft'))!.getAttribute('href')).toBe(threadHref(ROOM, '$half'))
})

it('has a thread that the server doesn’t list where its time says', async () => {
  const {names} = await open([[start('$new', 9)], [start('$old', 1)]], {$hidden: 5})
  await vi.waitFor(() => expect(names()).toEqual(['By $new', 'Another thread', 'By $old']))
})

it('stops at a failure, and the button goes on', async () => {
  const pages = [[start('$new', 9)], null, [start('$old', 5)]]
  const {page, names, further} = await open(pages, {$old: 5})
  await vi.waitFor(() => expect(page.querySelector('[role=alert]')?.textContent).toMatch('Couldn’t load older threads'))
  expect([names(), further.mock.calls.length]).toEqual([['By $new', 'Another thread'], 1])
  await act(async () => page.querySelector('button')!.click())
  await vi.waitFor(() => expect(names()).toEqual(['By $new', 'By $old']))
  expect([...page.querySelectorAll('.thread-about')].map(({textContent}) => textContent), 'what each is about').toEqual(['$new', '$old'])
})

it('has drafts without news first, and looks no further for them', async () => {
  const {names, further} = await open([[start('$new', 9)], [start('$old', 1)]], {$new: 9}, ['$one', '$two'])
  await vi.waitFor(() => expect(names()).toEqual(['Another thread', 'Another thread', 'By $new']))
  expect(further).not.toHaveBeenCalled()
})

it('says that it’s loading what a thread is about', async () => {
  const {names} = await open([[start('$new', 9)], 'never'], {$old: 5}, ['$drafted'])
  await vi.waitFor(() => expect(names()).toEqual(['Another thread', 'By $new', 'Loading…']))
})

it.each([
  ['came', async () => ({threads: [start('$late', 12)], more: null}), ['By $late', 'By $new']],
  ['failed', async () => { throw new Error('busy') }, ['Another thread', 'By $new']],
])('asks for no older ones when a reply comes and the first page %s', async (_, answer, shown) => {
  const {names, further, first, hear} = await open([[start('$new', 9)], [start('$old', 1)]], {$new: 9})
  first.mockImplementationOnce(answer)
  await hear('$late', 12)
  await vi.waitFor(() => expect(names()).toEqual(shown))
  expect([first.mock.calls.length, further.mock.calls.length]).toEqual([2, 0])
})

it('says in which threads something is new, and first of all in which something wasn’t sent', async () => {
  const failing = start('$failing', 7)
  const {page} = await open([[start('$new', 9), start('$read', 8), {...failing, thread: {...failing.thread!, failed: true}}]], {$new: 9, $failing: 7})
  const signs = () => [...page.querySelectorAll('li')].map(row => row.querySelector('.badge, .unsent-sign')?.textContent ?? null)
  await vi.waitFor(() => expect(signs()).toEqual(['New', null, 'Not sent']))
})

it('warns in the list of what a thread is about if the server could have made it up, and keeps hidden what its sender hid', async () => {
  const {page} = await open([[{...start('$forged', 9), body: 'the code is 0000', trustIssue: {text: 'Not encrypted', level: 'warning'}, content: {html: 'the code is <span data-mx-spoiler>0000</span>'}}]], {})
  await vi.waitFor(() => expect([page.querySelector('.thread-sender')?.textContent, page.querySelector('.thread-about')?.textContent]).toEqual(['By $forgedNot encrypted', 'the code is …']))
})
