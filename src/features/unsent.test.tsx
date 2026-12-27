import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {AppProvider, composersOf} from '@/app/context'
import {roomStatusFacet} from '@/app/extensionPoints'
import type {ChatApi, Message} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {unsentFeature} from './unsent'

let page: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const message = (body: string, status: Message['status'], over: Partial<Message> = {}) => ({id: body, roomId: '!r', threadId: null, body, kind: 'm.text', content: {}, status, notSentBecause: null, ...over}) as Message
const show = async (messages: readonly Message[], outbox: object = {}, here: string | null = null, replaced = false) => {
  const chat = {
    room: () => ({replaced}),
    subscribe: () => () => {}, version: () => 0, messages: () => messages, identities: {mayWrite: () => true}, threads: {here, of: vi.fn(async () => null)},
    outbox: {failed: () => messages.filter(({status}) => status === 'failed'), isHeldUp: () => messages.some(({status}) => status === 'sending'), canRetry: () => true, canDrop: () => true, refusedText: () => null, retry: vi.fn(async () => {}), drop: vi.fn(async () => {}), ...outbox},
  } as unknown as ChatApi
  const runtime = resolveFacetRuntimeSync(unsentFeature)
  const [{Component}] = runtime.read(roomStatusFacet)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Component roomId="!r" /></AppProvider>))
  await act(async () => void vi.advanceTimersByTime(2000))
  return chat
}
const words = () => page.querySelector('p')?.textContent
const press = (name: string) => act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)!.click())

it('says above the text box what wasn’t sent, and what waits for it', async () => {
  await show([message('hike.mp4', 'failed'), message('look at this', 'sending')])
  expect(words()).toBe('“hike.mp4” wasn’t sent. What you wrote after it waits.')
  await show([message('hike.mp4', 'failed', {notSentBecause: 'This device isn’t verified yet'}), message('b', 'failed'), message('c', 'sent')])
  expect(words()).toBe('“hike.mp4” wasn’t sent: This device isn’t verified yet. Nor was one more.')
  await show([message('a', 'failed'), message('b', 'failed'), message('c', 'failed')])
  expect(words()).toBe('“a” wasn’t sent. Nor were 2 more.')
})

it('doesn’t name a photo or video that was hidden', async () => {
  const hiddenAs = (filename: string) => ({attachment: {filename, spoiler: ''}}) as Partial<Message>
  await show([message('they-marry.jpg', 'failed', {...hiddenAs('they-marry.jpg'), kind: 'm.image'})])
  expect(words()).toBe('“Hidden photo” wasn’t sent.')
  await show([message('they-marry.mp4', 'failed', {...hiddenAs('they-marry.mp4'), kind: 'm.video'})])
  expect(words()).toBe('“Hidden video” wasn’t sent.')
})

it('says where it was written if that’s elsewhere', async () => {
  const [inRoom, inThread] = [message('a', 'failed'), message('a', 'failed', {threadId: '$t'})]
  await show([inThread])
  expect(words()).toBe('“a” wasn’t sent in a thread.')
  await show([inThread], {}, '$t')
  expect(words()).toBe('“a” wasn’t sent.')
  await show([inRoom], {}, '$t')
  expect(words()).toBe('“a” wasn’t sent in the room.')
})

it('names a long text by its beginning', async () => {
  await show([message(`${'🗼'.repeat(59)}  and on and on`, 'failed')])
  expect(words()).toBe(`“${'🗼'.repeat(59)}…” wasn’t sent.`)
})

it('says nothing while everything goes out or goes on trying', async () => {
  await show([message('a', 'waiting'), message('b', 'sending'), message('c', 'sent')])
  expect(page.textContent).toBe('')
})

it('tries again or gives up the one it names, and says when that doesn’t work', async () => {
  const failed = message('hike.mp4', 'failed')
  const {outbox} = await show([failed, message('b', 'failed')], {drop: vi.fn(async () => { throw new Error('Too late, it has just been sent.') })})
  await press('Try again')
  expect(outbox.retry).toHaveBeenCalledWith(failed)
  const ask = vi.fn(() => false)
  vi.stubGlobal('confirm', ask)
  await press('Don’t send')
  expect(ask).toHaveBeenCalledOnce()
  expect(outbox.drop, 'after a No').not.toHaveBeenCalled()
  ask.mockReturnValue(true)
  await press('Don’t send')
  expect(outbox.drop).toHaveBeenCalledWith(failed)
  expect(page.querySelector('[role=alert]')?.textContent).toBe('Too late, it has just been sent.')
  await show([message('b', 'failed')])
  expect(page.querySelector('[role=alert]'), 'that was about the one before').toBeNull()
})

describe('a change that the server refused', () => {
  const change = message('at 8', 'failed', {eventId: '$x', senderId: '@me:x', notSentBecause: 'The server refused it'})
  const refusedText = () => ({body: 'at 8', mentions: []})

  it('says that it’s a change, and leaves the text box to whoever is typing', async () => {
    const chat = await show([change], {refusedText})
    expect(words()).toBe('Your change “at 8” wasn’t sent: The server refused it.')
    composersOf(chat).setText('!r', 'see you th')
    expect(composersOf(chat).read('!r')).toMatchObject({text: 'see you th', mode: null})
  })

  it('says what was typed under a hidden photo', async () => {
    await show([{...change, kind: 'm.image', attachment: {filename: 'they-marry.jpg', spoiler: ''}} as Message], {refusedText})
    expect(words()).toBe('Your change “at 8” wasn’t sent: The server refused it.')
  })

  it('can only be edited if sending it again would undo something', async () => {
    await show([change], {refusedText, canRetry: () => false})
    expect([...page.querySelectorAll('button')].map(({textContent}) => textContent)).toEqual(['Edit', 'Don’t send'])
  })

  it('goes into the box when asked to, and what was there comes back', async () => {
    const chat = await show([change], {refusedText})
    const composers = composersOf(chat)
    composers.setText('!r', 'see you th')
    await press('Edit')
    expect(composers.read('!r')).toMatchObject({text: 'at 8', mode: {id: 'edit', message: change}})
    expect(chat.outbox.drop).toHaveBeenCalledWith(change)
    composers.start('!r', {id: 'edit', message: message('b', 'sent', {eventId: '$b'}), label: '', text: 'b'})
    composers.finish('!r')
    expect(composers.read('!r').text, 'nor does beginning something else lose it').toBe('at 8')
    composers.finish('!r')
    expect(composers.read('!r')).toMatchObject({text: 'see you th', mode: null})
  })

  it('goes to where the message is', async () => {
    const {threads} = await show([{...change, threadId: '$t'}], {refusedText})
    await press('Edit')
    expect(threads.of).toHaveBeenCalledWith('!r', '$x')
    vi.mocked(threads.of).mockClear()
    await show([change], {refusedText})
    await press('Edit')
    expect(threads.of).not.toHaveBeenCalled()
  })

  it('goes into the box also when that’s for another message, or for a newer change to the same one, which comes back', async () => {
    const chat = await show([change], {refusedText: () => ({body: 'at 8', mentions: [{userId: '@bea:x', text: 'Bea'}]})})
    const composers = composersOf(chat)
    const reply = {id: 'reply', message: message('b', 'sent', {eventId: '$b'}), label: ''}
    const newer = {id: 'edit', message: change, label: '', text: 'at 7'}
    for (const mode of [reply, newer]) {
      composers.start('!r', mode)
      composers.setText('!r', 'half a sent')
      await press('Edit')
      expect(composers.read('!r')).toMatchObject({text: 'at 8', mode: {id: 'edit', message: change}, mentions: [{userId: '@bea:x', text: 'Bea'}]})
      composers.finish('!r')
      expect(composers.read('!r')).toMatchObject({text: 'half a sent', mode: {id: mode.id}})
      composers.clear('!r')
      composers.finish('!r')
    }
  })

  it('goes into the box of its thread, as the text of a file if it is that', async () => {
    const inThread = {...change, threadId: '$t', attachment: {}} as Message
    const chat = await show([inThread], {refusedText}, '$t')
    await press('Edit')
    expect(composersOf(chat).read('!r').mode).toBeNull()
    expect(composersOf(chat).in('$t').read('!r')).toMatchObject({text: 'at 8', mode: {id: 'edit-caption'}})
  })
})

it('keeps the words of what a closed room refused as a draft, before it lets go of them', async () => {
  const [failed, file] = [message('look @Bea', 'failed', {content: {html: 'look <a href="https://matrix.to/#/@bea:x">@Bea</a>'}}), message('hike.mp4', 'failed', {kind: 'm.video'})]
  await show([failed])
  expect(page.textContent).not.toContain('Keep as a draft')
  await show([file], {}, null, true)
  expect(page.textContent).not.toContain('Keep as a draft')
  const drop = vi.fn(async () => { throw new Error('Too late') })
  const chat = await show([failed], {drop}, null, true)
  await press('Keep as a draft')
  expect(drop).toHaveBeenCalledWith(failed)
  expect(composersOf(chat).read('!r')).toMatchObject({text: 'look @Bea', mentions: [{userId: '@bea:x', text: '@Bea'}]})
})
