import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, onTestFinished, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {ChatApi, Message, ThreadPage} from '@/chat/api'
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

/** The names in the list, and how often the server was asked for more. `pages` are its answers, and null for one that fails. */
const open = async (pages: (Message[] | null)[], news: Record<string, number>, drafts: string[] = []) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const further = vi.fn()
  const left = [...pages]
  const next = async (): Promise<ThreadPage> => {
    const threads = left.shift()
    if (!threads) throw new Error('busy')
    return {threads, more: left.length ? () => { further(); return next() } : null}
  }
  const kept = createDevice().reopen()
  drafts.forEach(id => kept.save('text', `${ROOM} ${id}`, {text: 'half'}))
  const chat = {
    subscribe: () => () => {}, version: () => 0, messages: () => [], drafts: kept,
    threads: {here: null, list: next, unread: (_: string, id?: string) => (id === undefined ? 1 : Number(id in news)), news: () => Object.entries(news).map(([threadId, at]) => ({threadId, at, notifying: 0}))},
  } as unknown as ChatApi
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  onTestFinished(() => act(async () => root.unmount()))
  const names = () => [...page.querySelectorAll('.thread-sender')].map(({textContent}) => textContent)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><ThreadList roomId={ROOM} /></AppProvider>))
  return {page, names, further}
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
})

it('has a draft without news first, if the server doesn’t list its thread', async () => {
  const {names} = await open([[start('$new', 9)]], {}, ['$drafted'])
  await vi.waitFor(() => expect(names()).toEqual(['Another thread', 'By $new']))
})
