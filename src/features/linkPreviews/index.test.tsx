import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {Composer} from '@/app/Composer'
import {AppProvider, useComposers} from '@/app/context'
import {composerModesFacet, roomStatusFacet, settingsFacet} from '@/app/extensionPoints'
import {passTime, stopClock} from '@/app/settled.testing'
import {typeInto} from '@/app/typing.testing'
import type {ChatApi, Message, OutgoingText} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {linkIn} from '@/chat/ownLinkPreviews'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import type {Found} from './readLinks'
import {linkPreviewsFeature} from '.'

const reading = vi.hoisted(() => ({tell: [] as ((found: Found) => void)[]}))
vi.mock('./readLinks', () => ({readLink: async (_: unknown, tell: (found: Found) => void) => void reading.tell.push(tell)}))

const LINK = 'https://example.org/post'
const runtime = resolveFacetRuntimeSync([
  linkPreviewsFeature, composerModesFacet.of({id: 'reply', send: (text, message, chat) => chat.sendText(message.roomId, {...text, replyTo: message})}), composerModesFacet.of({id: 'edit', send: async text => void sent.push(text)}),
])
const [{Component: Above}] = runtime.read(roomStatusFacet)
const [{Component: Setting}] = runtime.read(settingsFacet)

let sent: OutgoingText[]
let chat: ChatApi
let composers: ReturnType<typeof useComposers>
let page: HTMLElement
let root: Root
const Tap = () => {
  composers = useComposers()
  return null
}
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  stopClock()
  ;[sent, reading.tell] = [[], []]
  chat = standIn({drafts: createDevice().reopen(), linkPreviews: {linkIn, uploadPicture: async () => 'mxc://achat.invalid/1'}, sendText: async (_: string, text: OutgoingText) => void sent.push(text)})
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Tap /><Above roomId="!r" /><Composer roomId="!r" /><Setting /></AppProvider>))
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
})
const write = (text: string) => act(async () => typeInto(page.querySelector('textarea')!, text))
const learn = (found: Found = {words: {title: 'A post', description: ''}}) => act(async () => reading.tell.at(-1)!(found))
const press = (name: string) => act(async () => {
  passTime(1000) // a tap right after something came would be dropped
  ;[...page.querySelectorAll('button')].find(button => [button.textContent, button.getAttribute('aria-label')].includes(name))!.click()
})
const card = () => page.querySelector('.own-link-card')?.textContent

it('shows a card for a link once something is known, and sends it along', async () => {
  await write(LINK)
  expect(card()).toBeUndefined()
  await learn()
  expect(card()).toBe('A postexample.org×')
  await press('Send')
  expect(sent).toEqual([{body: LINK, mentions: [], linkPreview: {url: LINK, title: 'A post', description: '', picture: null}}])
  expect(card()).toBeUndefined()
})

it('sends at once without one that isn’t there yet', async () => {
  await write(LINK)
  await press('Send')
  expect(sent).toEqual([{body: LINK, mentions: []}])
})

it('sends without it after somebody took it away', async () => {
  await write(LINK)
  await learn()
  await press('Send without this preview')
  expect(card()).toBeUndefined()
  await press('Send')
  expect(sent).toMatchObject([{linkPreview: null}])
})

it('goes with an answer, and has no part in changing a message', async () => {
  const message = {eventId: '$1', roomId: '!r', senderId: '@b:x'} as Message
  await write(LINK)
  await learn()
  await act(async () => composers.start('!r', {id: 'edit', message, label: 'Edit', text: 'https://example.com/ '}))
  expect([card(), reading.tell.length]).toEqual([undefined, 1])
  await press('Send')
  expect(sent).toEqual([{body: 'https://example.com/', mentions: []}])
  expect(card(), 'the draft is back').toBe('A postexample.org×')
  await act(async () => composers.start('!r', {id: 'reply', message, label: 'Reply', replyTo: message}))
  await press('Send')
  expect(sent[1]).toMatchObject({body: LINK, replyTo: message, linkPreview: {title: 'A post'}})
})

it('asks nobody once it’s turned off', async () => {
  const box = page.querySelector<HTMLInputElement>('input[type=checkbox]')!
  expect(box.checked).toBe(true)
  await act(async () => box.click())
  expect(box.checked).toBe(false)
  await write(LINK)
  await press('Send')
  expect([reading.tell.length, sent]).toEqual([0, [{body: LINK, mentions: []}]])
})
