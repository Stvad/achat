import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, Message} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {Composer} from './Composer'
import type {ComposerMode} from './composers'
import {AppProvider, useComposers} from './context'
import {composerActionsFacet, composerModesFacet} from './extensionPoints'

const answerTo = (eventId: string): ComposerMode => {
  const message = {eventId, roomId: 'a', senderId: '@b:x'} as Message
  return {id: 'reply', message, label: `Reply to ${eventId}`, replyTo: message}
}
let went: string[]
let chat: ChatApi
let composers: ReturnType<typeof useComposers>
let root: Root
let page: HTMLElement
const Tap = () => {
  composers = useComposers()
  return null
}
const box = () => page.querySelector('textarea')!
const button = () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === 'Send')!

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  went = []
  chat = {
    subscribe: () => () => {}, version: () => 0, threads: {here: null}, drafts: createDevice().reopen(),
    sendText: async (_: string, {body}: {body: string}) => void went.push(body),
  } as unknown as ChatApi
  const replies = composerModesFacet.of({id: 'reply', send: async ({body}, about) => void went.push(`${body}, to ${about.eventId}`)})
  const files = composerActionsFacet.of({id: 'files', Component: () => <><dialog open><button onClick={() => went.push('a file')}>Send it</button></dialog><button onClick={() => went.push('a recording')}>Record</button></>})
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([replies, files])}><Tap /><Composer roomId="a" /></AppProvider>))
  // An answer that didn't send waits, because the box has another one.
  await act(async () => {
    composers.start('a', answerTo('$2'))
    composers.setText('a', 'yes')
    composers.restore('a', {body: 'no'}, answerTo('$1'))
  })
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
})

const at = (time: number, event: Event) => Object.defineProperty(event, 'timeStamp', {value: time})
const tap = (time: number) => act(async () => void button().dispatchEvent(at(time, new MouseEvent('click', {bubbles: true}))))
const enter = (time: number, repeat = false) => act(async () => void box().dispatchEvent(at(time, new KeyboardEvent('keydown', {key: 'Enter', repeat, bubbles: true, cancelable: true}))))

it.each([['tap', tap], ['press of Enter', enter]])('sends one message for a double %s, although another one comes into the box', async (_, send) => {
  await send(1000)
  expect([went, box().value]).toEqual([['yes, to $2'], 'no'])
  await send(1200)
  expect([went, box().value]).toEqual([['yes, to $2'], 'no'])
  await send(3000)
  expect([went, box().value]).toEqual([['yes, to $2', 'no, to $1'], ''])
})

it('Escape gives up an answer, and means nothing else after that', async () => {
  const press = async () => {
    const event = new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true})
    await act(async () => void box().dispatchEvent(event))
    return event.defaultPrevented
  }
  expect(page.textContent).toContain('Reply to $2')
  expect(await press()).toBe(true)
  expect(page.textContent).not.toContain('Reply to $2')
})

it('sends one message however long Enter is held down', async () => {
  await enter(1000)
  for (const time of [1500, 1530, 1560]) await enter(time, true)
  expect(went).toEqual(['yes, to $2'])
})

it.each([['tapping', tap], ['pressing Enter', enter]])('sends what someone types quickly after sending, by %s', async (_, send) => {
  await send(1000)
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), 'no!')
    box().dispatchEvent(new Event('input', {bubbles: true}))
  })
  await send(1300)
  expect(went).toEqual(['yes, to $2', 'no!, to $1'])
})

it('sends files however soon after a text, because someone opened their dialog since', async () => {
  await tap(1000)
  await act(async () => void page.querySelector('dialog button')!.dispatchEvent(at(1200, new MouseEvent('click', {bubbles: true}))))
  expect(went).toEqual(['yes, to $2', 'a file'])
})

it('doesn’t take the second half of a double tap on a sheet’s “Send” for a press of what was behind it', async () => {
  const record = (time: number, taps = 1) => act(async () => void [...page.querySelectorAll('button')].find(({textContent}) => textContent === 'Record')!.dispatchEvent(at(time, new MouseEvent('click', {bubbles: true, detail: taps}))))
  await record(performance.now())
  expect(went.length).toBe(1)
  await act(async () => void page.querySelector('dialog')!.dispatchEvent(new Event('close')))
  await record(performance.now() + 100, 2)
  expect(went.length).toBe(1)
  await record(performance.now() + 100, 0)
  expect(went.length, 'a key isn’t over anything').toBe(2)
  await vi.waitFor(() => expect(page.querySelector('[data-settling]')).toBeNull())
  await record(performance.now() + 1000)
  expect(went.length).toBe(3)
})

it('puts the cursor after what’s there once the box gets the focus, and not before, or the box could take the focus', async () => {
  const move = vi.spyOn(HTMLTextAreaElement.prototype, 'setSelectionRange')
  await act(async () => root.render(null))
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Composer roomId="a" /></AppProvider>))
  expect([box().value, move.mock.calls.length]).toEqual(['yes', 0])
  await act(async () => box().focus())
  expect(box().selectionStart).toBe(3)
  box().setSelectionRange(1, 1)
  await act(async () => {
    box().blur()
    box().focus()
  })
  expect(box().selectionStart).toBe(1)
  move.mockRestore()
})
