import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {answer} from '@/app/ask.testing'
import {AppProvider, composersOf, ThreadProvider} from '@/app/context'
import type {ChatApi, Message, RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {toOutgoing} from '../../../shared/markdown'
import {losesFormatting} from '@/chat/formatting'
import {Attach} from './Attach'
import {canForward, Forward, quoted} from './Forward'
import {stagingOf} from './staging'

const picture = {id: '1', eventId: '$1', roomId: 'a', kind: 'm.image', caption: 'their words', attachment: {filename: 'lake.jpg'}} as Message
const text = {...picture, kind: 'm.text', body: 'one\n\ntwo @room', caption: null, attachment: null, content: {}} as Message
const FROM = '#/room/a/forward/%241'
let shown: Message[]
let changed: () => void
let version: number
let media: PromiseWithResolvers<Blob>
let chat: ChatApi
let root: Root
let page: HTMLElement

const change = (messages: Message[]) => act(async () => {
  shown = messages
  version++
  changed()
})
const pickB = () => act(async () => [...page.querySelectorAll<HTMLButtonElement>('.pick')].find(({textContent}) => textContent!.includes('Room b'))!.click())

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  media = Promise.withResolvers()
  shown = [picture]
  version = 0
  chat = standIn({
    subscribe: (listener: () => void) => { changed = listener; return () => {} }, version: () => version, messages: () => shown, media: () => media.promise,
    rooms: () => ['a', 'b'].map(id => ({id, name: `Room ${id}`, encrypted: true, invited: false, preview: '', lastActivity: 0}) as RoomSummary),
    attachments: {refusal: async () => null, smallerPhotos: async () => null, location: {look: async () => 'none', isKept: async () => false}, send: vi.fn()},
    changes: {losesFormatting}, roomSettings: {mentionsEveryone: () => false},
  })
  location.hash = FROM
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Forward roomId="a" argument="$1" /></AppProvider>))
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
})

it('puts the picture in the conversation picked, without the sender’s words, and sends nothing', async () => {
  await pickB()
  await act(async () => media.resolve(new Blob(['x'], {type: 'image/jpeg'})))
  const {items: [{file}], caption} = stagingOf(chat).of('b')
  expect([file.name, file.type, file.size, caption]).toEqual(['lake.jpg', 'image/jpeg', 1, ''])
  expect(location.hash).toBe('#/room/b')
  expect(chat.attachments.send).not.toHaveBeenCalled()
})

it.each([['a picture', picture], ['a text', {...text, body: 'one'}]])('puts %s from a thread in the other conversation itself', async (_, message) => {
  const thread = {...chat}
  Object.assign(chat.threads, {in: () => thread})
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><ThreadProvider roomId="a" threadId="$t"><Forward roomId="a" argument="$1" /></ThreadProvider></AppProvider>))
  await change([message as Message])
  await pickB()
  await act(async () => media.resolve(new Blob(['x'], {type: 'image/jpeg'})))
  expect([stagingOf(chat).of('b').items.length, composersOf(chat).read('b').text]).toEqual(message.kind === 'm.image' ? [1, ''] : [0, '> one\n'])
})

it('passes a document on under a name that shows what kind of file it is', async () => {
  await change([{...picture, kind: 'm.file', body: 'plan\u202Efdp.exe', attachment: {filename: 'plan\u202Efdp.exe'}} as Message])
  await pickB()
  expect(page.textContent).toContain('Loading planfdp.exe…')
  await act(async () => media.resolve(new Blob(['x'], {type: 'application/x-msdownload'})))
  expect(stagingOf(chat).of('b').items[0].file.name).toBe('planfdp.exe')
  await act(async () => stagingOf(chat).add('b', [new File(['x'], 'own\u202Efdp.exe')]))
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Attach roomId="b" /></AppProvider>))
  expect([...page.querySelectorAll('.staged-file b')].map(({textContent}) => textContent)).toEqual(['planfdp.exe', 'ownfdp.exe'])
})

it('keeps a photo that its sender hid hidden: it’s neither named nor shown, and goes on with the mark, also after achat closed', async () => {
  const device = createDevice()
  chat.drafts = device.reopen()
  await change([{...picture, attachment: {filename: 'they-marry.jpg', spoiler: ''}} as Message])
  await pickB()
  expect(page.textContent).toContain('Loading the hidden photo…')
  await act(async () => media.resolve(new Blob(['x'], {type: 'image/jpeg'})))
  await vi.waitFor(async () => expect((await device.reopen().files.all('files')).length).toBe(1))
  for (const again of [chat, {...chat, drafts: device.reopen()}]) {
    await stagingOf(again).loaded
    await act(async () => root.render(<AppProvider chat={again} runtime={resolveFacetRuntimeSync([])}><Attach roomId="b" /></AppProvider>))
    const staged = page.querySelector('.staging li')!
    expect(staged.querySelector('img')).toBeNull()
    expect(staged.textContent).toContain('Hidden photo')
    expect(staged.innerHTML).not.toContain('they-marry')
  }
  await stagingOf(chat).send('b')
  expect(chat.attachments.send).toHaveBeenCalledWith('b', expect.objectContaining({spoiler: true}))
})

it('doesn’t name a hidden photo either when something is wrong with it', async () => {
  const [refusal, look] = [vi.fn(async ({name}: File) => `${name} is too large.`), async () => 'unclear' as const]
  Object.assign(chat.attachments, {refusal, location: {look, isKept: async () => false}})
  chat.drafts.files.keep = async () => false
  await change([{...picture, attachment: {filename: 'they-marry.jpg', spoiler: ''}} as Message])
  await pickB()
  await act(async () => media.resolve(new Blob(['x'], {type: 'image/jpeg'})))
  const said = async () => {
    await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Attach roomId="b" /></AppProvider>))
    await act(async () => stagingOf(chat).send('b'))
    expect(page.innerHTML).not.toContain('they-marry')
    return page.textContent
  }
  expect(await said()).toMatch(/Hidden photo is too large.*Nothing was sent. First take out Hidden photo/)
  refusal.mockResolvedValue(null as never)
  stagingOf(chat).clear('b')
  location.hash = FROM
  media = Promise.withResolvers()
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><Forward roomId="a" argument="$1" /></AppProvider>))
  await pickB()
  await act(async () => media.resolve(new Blob(['x'], {type: 'image/jpeg'})))
  expect(await said()).toMatch(/Hidden photo is not kept on this device.*First decide about Hidden photo.*Hidden photo may say where it was taken/)
})

it('puts a text in the text box of the conversation picked, as a quote, and sends nothing', async () => {
  await change([text])
  await pickB()
  expect(composersOf(chat).read('b').text).toBe('> one\n>\n> two @room\n')
  expect(location.hash).toBe('#/room/b')
})

it('keeps what’s in that text box already, below the quote', async () => {
  composersOf(chat).setText('b', 'half a thought')
  await change([{...text, body: 'one'}])
  await pickB()
  expect(composersOf(chat).read('b').text).toBe('> one\n\nhalf a thought')
})

it('forwards one’s own words as they are', async () => {
  await change([{...text, mine: true}])
  await pickB()
  expect(composersOf(chat).read('b').text).toBe(text.body)
})

it('keeps who was named in one’s own words, but calls nobody whom somebody else named', async () => {
  const html = 'hi <a href="https://matrix.to/#/@ann:x.org">Ann</a>'
  await change([{...text, mine: true, body: 'hi Ann', content: {html}}])
  await pickB()
  expect(composersOf(chat).read('b')).toMatchObject({text: 'hi Ann', mentions: [{text: 'Ann', userId: '@ann:x.org'}]})
  composersOf(chat).clear('b')
  await change([{...text, body: 'hi Ann', content: {html}}])
  await pickB()
  expect(composersOf(chat).read('b')).toMatchObject({text: '> hi Ann\n', mentions: []})
})

it.each(['\r', '\r\n', '\u2028', '\u2029', '\n```\n', '\n\n\n', '\n---\n', '\n- ', '\n\uE000'])('keeps all of it in the quote, and calls nobody, with %j in it', between => {
  const {formatted, mentions_room} = toOutgoing({body: `${quoted(`one${between}@room`)}and mine`})
  const {body} = new DOMParser().parseFromString(formatted!, 'text/html')
  expect([body.children.length, body.lastChild!.textContent, mentions_room]).toEqual([1, 'and mine', false])
  expect(body.querySelector('blockquote')!.textContent).toMatch(/one.*@room/s)
})

it('does nothing more once someone left while it was loading', async () => {
  await pickB()
  await act(async () => root.render(null))
  await act(async () => media.resolve(new Blob(['x'])))
  expect(stagingOf(chat).of('b').items).toEqual([])
  expect(location.hash).toBe(FROM)
})

it('doesn’t pass on what was deleted while it was loading', async () => {
  await pickB()
  await change([])
  await act(async () => media.resolve(new Blob(['x'])))
  expect(stagingOf(chat).of('b').items).toEqual([])
  expect(location.hash).toBe(FROM)
})

it.each([
  ['a document', 'm.file', 'application/pdf', 'application/pdf'],
  ['a picture without a type', 'm.image', null, 'image/jpeg'],
  ['a picture with a common wrong type', 'm.image', 'image/jpg', 'image/jpeg'],
  ['a picture said to be unknown', 'm.image', 'application/octet-stream', 'image/jpeg'],
  ['a video without a type', 'm.video', null, 'video/mp4'],
  ['a video said to be a sound', 'm.video', 'audio/mpeg', 'video/mp4'],
  ['a video that could run script', 'm.video', 'video/svg+xml', 'application/octet-stream'],
  ['a picture that could run script', 'm.image', 'image/svg+xml', 'application/octet-stream'],
])('says what it is, for %s', async (_, kind, mime, expected) => {
  await change([{...picture, kind, attachment: {...picture.attachment!, mime}}])
  await pickB()
  await act(async () => media.resolve(new Blob(['x'], {type: 'application/octet-stream'}))) // as chat.media gives these
  expect(stagingOf(chat).of('b').items[0].file.type).toBe(expected)
})

it('says why it failed, and lets you pick again', async () => {
  await pickB()
  await act(async () => media.reject(new Error('You’re offline.')))
  expect(page.querySelector('[role=alert]')!.textContent).toBe('You’re offline.')
  expect(page.querySelectorAll('.pick').length).toBe(2)
  expect(location.hash).toBe(FROM)
})

it.each([
  ['hidden words', 'it was him', 'it was <span data-mx-spoiler>him</span>'],
  ['code, which a quote has no room for', '```\nx\n```', '<pre><code>x\n</code></pre>'],
])('asks before a text goes that would lose %s', async (_, body, html) => {
  const losing = [{...text, body, content: {html}}]
  await change(losing)
  await pickB()
  expect(await answer('Cancel')).toMatch(/^Forward this message without some of its formatting\?/)
  expect([composersOf(chat).read('b').text, location.hash]).toEqual(['', FROM])
  await pickB()
  await change([]) // its sender deletes it
  await answer('Forward anyway')
  expect([composersOf(chat).read('b').text, location.hash]).toEqual(['', FROM])
  await change(losing)
  await pickB()
  await answer('Forward anyway')
  expect(composersOf(chat).read('b').text).toBe(quoted(body))
})

it('is offered for pictures, videos, files and texts that have been sent', () => {
  const offered = (more: Partial<Message>) => canForward({...picture, ...more})
  expect([offered({}), offered({kind: 'm.video'}), offered({kind: 'm.file'}), canForward(text)]).toEqual([true, true, true, true])
  expect([offered({eventId: null}), offered({kind: 'm.audio'}), offered({kind: 'm.sticker'}), canForward({...text, eventId: null}), canForward({...text, body: ''}), offered({kind: 'm.poll', attachment: null, caption: null})]).toEqual([false, false, false, false, false, false])
})
