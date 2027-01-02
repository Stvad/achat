import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, onTestFinished, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {ChatApi, PlaceIn} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {beforeSendingFacet, composerSuggestersFacet} from '@/app/extensionPoints'
import {Attach} from './Attach'
import {stagingOf} from './staging'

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

const pass = (ms: number) => act(async () => vi.advanceTimersByTime(ms))
const button = (name: string) => [...page.querySelectorAll('button')].find(({textContent, ariaLabel}) => [textContent, ariaLabel].includes(name))!
let clicks = 0
/** Each somewhere else, or it could be taken for the second half of a double tap. */
const click = (what: Element) => what.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, clientX: 100 * ++clicks}))
const status = () => page.querySelector('dialog [role=status]')?.textContent
const open = async ({refused = null, keeps = false, isKept = async () => keeps, drafts = createDevice().reopen(), more = []}: {refused?: string | null; keeps?: boolean; isKept?: () => Promise<boolean>; drafts?: ChatApi['drafts']; more?: Parameters<typeof resolveFacetRuntimeSync>[0]} = {}) => {
  const send = vi.fn(() => new Promise<void>(() => {}))
  let found: (place: PlaceIn) => void = () => {}
  const look = () => new Promise<PlaceIn>(resolve => { found = resolve })
  const chat = standIn({
    drafts, roomSettings: {mentionsEveryone: () => false}, people: {inRoom: async () => []}, attachments: {refusal: async () => refused, smallerPhotos: async () => null, send, location: {look, isKept, keep: async () => {}}},
  })
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync(more)}><Attach roomId="!r" /></AppProvider>))
  await act(async () => void stagingOf(chat).add('!r', [new File(['x'], 'a.mp4')]))
  return {chat, send, found: (place: PlaceIn) => act(async () => found(place))}
}
const videos = () => [...page.querySelectorAll<HTMLVideoElement>('.staged-files video')]
const lastWithoutPicture = () => [...page.querySelectorAll('.staged-file')].at(-1)?.textContent
const openWithVideos = async (...names: string[]) => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
  onTestFinished(() => void vi.restoreAllMocks())
  const {chat} = await open()
  await act(async () => void stagingOf(chat).add('!r', names.map(name => new File(['x'], name, {type: 'video/mp4'}))))
  return {chat, chosen: videos()}
}

it('plays a chosen video only until it has a picture, jumps a little where it may not play, and shows its name and size if it can’t', async () => {
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValueOnce()
    .mockRejectedValueOnce(new DOMException('', 'NotAllowedError')).mockRejectedValueOnce(new DOMException('', 'AbortError'))
  const pictures: (() => void)[] = []
  HTMLVideoElement.prototype.requestVideoFrameCallback = then => pictures.push(() => then(0, {} as VideoFrameCallbackMetadata))
  onTestFinished(() => void Reflect.deleteProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback'))
  const {chat, chosen} = await openWithVideos('lake.mp4', 'hill.mp4', 'sea.mp4')
  expect([play.mock.contexts, chosen.map(({muted}) => muted), pause.mock.calls.length]).toEqual([chosen, [true, true, true], 0])
  expect(chosen.map(({currentTime}) => currentTime)).toEqual([0, 0.001, 0])
  // Or an iPhone would open it over everything, and WebKit on Linux freeze (`leavePreviewsEmpty` in scripts/browser/fixture.mjs).
  expect(page.querySelectorAll('video[playsinline][preload=metadata]').length).toBe(3)
  await act(async () => stagingOf(chat).setCaption('!r', 'by the lake'))
  expect(play, 'not again with each letter').toHaveBeenCalledTimes(3)
  pictures[0]()
  expect(pause.mock.contexts).toEqual([chosen[0]])
  await act(async () => void chosen[2].dispatchEvent(new Event('error')))
  expect([videos().length, lastWithoutPicture()]).toEqual([2, 'sea.mp41 B'])
})

it('shows the name and size of a chosen video once it’s clear that there’s nothing to see in it', async () => {
  const {chosen: [film, talk]} = await openWithVideos('lake.mp4', 'talk.mp4')
  const both = (event: string) => act(async () => [film, talk].forEach(video => video.dispatchEvent(new Event(event))))
  await both('loadedmetadata')
  Object.defineProperty(film, 'videoWidth', {value: 320}) // Safari can know it only by now
  await both('loadeddata')
  expect([videos(), lastWithoutPicture()]).toEqual([[film], 'talk.mp41 B'])
})

it('leaves a chosen video alone in a browser that doesn’t tell when there’s a picture', async () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  const {chosen} = await openWithVideos('lake.mp4')
  expect([chosen.length, play.mock.calls.length]).toEqual([1, 0])
})

it('says that a caption goes as typed where an extension would change a message', async () => {
  const says = () => page.textContent.includes('This is sent as you typed it')
  const {chat} = await open({more: beforeSendingFacet.of({id: 'arrows', words: typed => typed.replace('->', '→')})})
  const caption = (words: string) => act(async () => stagingOf(chat).setCaption('!r', words))
  await caption('the lake')
  expect(says()).toBe(false)
  await caption('to -> the lake')
  expect(says()).toBe(true)
})

it('says that it’s checking only once that takes a while, and until it’s done', async () => {
  const {found} = await open()
  await pass(400)
  expect(status()).toBeUndefined()
  await pass(200)
  expect(status()).toBe('Checking…')
  await found('none')
  expect(status()).toBeUndefined()
})

it.each(['the button', 'Escape'])('can be cancelled while it’s checking, also after Send (%s)', async how => {
  const {chat, send, found} = await open()
  await act(async () => click(button('Send')))
  await pass(600)
  expect([status(), button('Sending…').disabled, button('Cancel').disabled]).toEqual(['Checking…', true, false])
  await act(async () => how === 'Escape' ? void page.querySelector('dialog')!.dispatchEvent(new Event('cancel', {cancelable: true})) : click(button('Cancel')))
  await found('none')
  expect(send).not.toHaveBeenCalled()
  expect(stagingOf(chat).of('!r').items).toEqual([])
})

const place = () => [...page.querySelectorAll<HTMLInputElement>('dialog input[type=checkbox]')].map(box => [box.closest('label')!.textContent.slice(0, 11), box.checked, box.disabled])

it.each<[PlaceIn, boolean, unknown[]]>([
  ['known', true, [['Include loc', true, false]]], ['known', false, [['Include loc', false, false]]],
  ['unclear', true, [['Include loc', true, false]]], ['unclear', false, [['Send anyway', false, false]]],
])('says nothing about places until it’s known whether the chat keeps them (%s, %s)', async (found, keeps, said) => {
  let answer: (keeps: boolean) => void = () => {}
  const opened = await open({isKept: () => new Promise(resolve => { answer = resolve })})
  await opened.found(found)
  expect([place(), status()]).toEqual([[], undefined])
  await pass(600)
  expect([place(), status()]).toEqual([[], 'Checking…'])
  await act(async () => answer(keeps))
  expect([place(), status()]).toEqual([said, undefined])
})

it('sends a file as its box said when Send was pressed, whatever the chat is set to by then', async () => {
  let keeps = false
  const {send, found} = await open({isKept: async () => keeps})
  await found('known')
  expect(place()).toEqual([['Include loc', false, false]])
  keeps = true
  await act(async () => click(button('Send')))
  expect(place()).toEqual([['Include loc', false, true]])
  expect(send).toHaveBeenCalledWith('!r', expect.objectContaining({withoutPlace: true}))
})

it('sends a file that may say where it was taken only once somebody ticked that, and says so', async () => {
  const {send, found} = await open()
  await found('unclear')
  await act(async () => click(button('Send')))
  expect(send).not.toHaveBeenCalled()
  expect(page.querySelector('dialog [role=alert]')?.textContent).toContain('First decide about a.mp4')
  await act(async () => click(page.querySelector('dialog input[type=checkbox]')!))
  expect(place()).toEqual([['Send anyway', true, false]])
  await act(async () => click(button('Send')))
  expect(send).toHaveBeenCalledWith('!r', expect.objectContaining({evenWithPlace: true}))
})

it('keeps the box of a chat that kept places in view after it’s unticked, to change it back', async () => {
  const {found} = await open({keeps: true})
  await found('unclear')
  const [box] = page.querySelectorAll<HTMLElement>('dialog input[type=checkbox]')
  await act(async () => click(box))
  expect(place()).toEqual([['Include loc', false, false], ['Send anyway', false, false]])
  await act(async () => click(box))
  expect(place()).toEqual([['Include loc', true, false]])
})

it('keeps the box in view also after the file that brought it was taken out', async () => {
  const {chat, found} = await open()
  await found('known')
  await act(async () => click(page.querySelector('dialog input[type=checkbox]')!))
  await act(async () => void stagingOf(chat).add('!r', [new File(['x'], 'b.psd')]))
  await found('unclear')
  await act(async () => stagingOf(chat).remove('!r', stagingOf(chat).of('!r').items[0].id))
  expect(place()).toEqual([['Include loc', true, false]])
})

it('gives the next files as long as the first before it says that it’s checking', async () => {
  const {chat} = await open()
  await act(async () => stagingOf(chat).clear('!r'))
  await pass(600)
  await act(async () => void stagingOf(chat).add('!r', [new File(['x'], 'b.mp4')]))
  expect(status()).toBeUndefined()
})

it('says nothing about checking, and can’t be cancelled, once the file goes out', async () => {
  const {chat, send} = await open({keeps: true})
  await pass(600)
  await act(async () => click(button('Send')))
  expect(send).toHaveBeenCalled()
  expect([status(), button('Cancel').disabled]).toEqual([undefined, true])
  await act(async () => void page.querySelector('dialog')!.dispatchEvent(new Event('cancel', {cancelable: true})))
  expect(stagingOf(chat).of('!r').items.length).toBe(1)
})

it('says at once that a file is too large, and nothing about keeping it', async () => {
  const {chat} = await open({refused: 'a.mp4 is too large.'})
  expect([...page.querySelectorAll('[role=alert]')].map(({textContent}) => textContent)).toEqual(['a.mp4 is too large.'])
  const addLarge = (to: typeof chat) => act(async () => void stagingOf(to).add('!r', [Object.defineProperty(new File(['x'], 'b.mp4'), 'size', {value: 200_000_000})]))
  const unkept = 'too large to be kept on this device'
  await addLarge(chat)
  expect(page.textContent).not.toContain(unkept)
  await addLarge((await open()).chat)
  expect(page.textContent, 'if the server takes it').toContain(unkept)
})

it('says beside the caption that it isn’t kept on a full device, for as long as that’s so', async () => {
  let [isKept, tell] = [true, () => {}]
  const drafts = {...createDevice().reopen(), texts: {areKept: () => isKept, subscribe: (listener: () => void) => { tell = listener; return () => {} }}}
  const {chat} = await open({drafts})
  const says = () => page.querySelector('dialog')!.textContent.includes('What you’re writing isn’t kept on this device')
  const turn = (to: boolean) => act(async () => {
    isKept = to
    tell()
  })
  await turn(false)
  expect(says(), 'nothing is written yet').toBe(false)
  await act(async () => stagingOf(chat).setCaption('!r', 'from the lake'))
  expect(says()).toBe(true)
  await turn(true)
  expect(says()).toBe(false)
})

it('Enter sends, but not while it’s still held from before, nor the one that ends composing a word, which Safari says only by its code', async () => {
  const {send} = await open({keeps: true})
  const press = (more: KeyboardEventInit) => act(async () => void page.querySelector('dialog textarea')!.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true, ...more})))
  await press({keyCode: 229})
  await press({repeat: true})
  expect(send).not.toHaveBeenCalled()
  await press({})
  expect(send).toHaveBeenCalled()
})

const people = composerSuggestersFacet.of({id: 'people', trigger: /@\w*$/, suggest: async () => ['Ann', 'Bob'].map(name => ({id: name, label: name, text: `@${name} `, mention: {userId: `@${name}:x`, text: `@${name}`}}))})
const captionBox = () => page.querySelector<HTMLTextAreaElement>('dialog textarea')!
const options = () => [...page.querySelectorAll<HTMLElement>('dialog [role=option]')]
const write = (words: string) => act(async () => {
  captionBox().focus()
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(captionBox(), words)
  captionBox().setSelectionRange(words.length, words.length)
  captionBox().dispatchEvent(new InputEvent('input', {bubbles: true, inputType: 'insertText', data: words.at(-1)}))
})
const pressIn = async (key: string, more: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', {...more, key, bubbles: true, cancelable: true})
  await act(async () => void captionBox().dispatchEvent(event))
  return event.defaultPrevented
}

it('on a tablet, ⌘ and Enter send from the caption, and Enter alone doesn’t', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({matches: query === '(pointer: coarse)'}))
  const {send} = await open({keeps: true})
  const press = (more: KeyboardEventInit = {}) => act(async () => void page.querySelector('dialog textarea')!.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true, ...more})))
  await press()
  await pass(600)
  expect(send).not.toHaveBeenCalled()
  await press({metaKey: true})
  await pass(600)
  expect(send).toHaveBeenCalledOnce()
})

it('on a tablet, gives the caption the focus once a keyboard was used, and otherwise with the first letter', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({matches: query === '(pointer: coarse)'}))
  const at = () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent
  const press = (key: string, more: KeyboardEventInit = {}) => act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...more})))
  const {chat, send} = await open({keeps: true})
  expect(at()).toBe('Send')
  await press('c', {metaKey: true})
  expect(at()).toBe('Send')
  await press('T')
  expect(at()).toBe('Caption')
  expect(send).not.toHaveBeenCalled()
  await act(async () => stagingOf(chat).clear('!r'))
  document.documentElement.dataset.hasKeyboard = ''
  onTestFinished(() => { delete document.documentElement.dataset.hasKeyboard })
  await act(async () => void stagingOf(chat).add('!r', [new File(['x'], 'b.mp4')]))
  expect(at()).toBe('Caption')
})

it('on a tablet, ⌘ and Enter send also before anything was typed', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({matches: query === '(pointer: coarse)'}))
  const {send} = await open({keeps: true})
  const event = new KeyboardEvent('keydown', {key: 'Enter', metaKey: true, bubbles: true, cancelable: true})
  await act(async () => void button('Send').dispatchEvent(event))
  await pass(600)
  expect([send.mock.calls.length, event.defaultPrevented]).toEqual([1, true])
})

it('offers people in a caption, and Enter takes one instead of sending', async () => {
  const {chat, send} = await open({keeps: true, more: people})
  await write('look @')
  expect(options().map(({textContent}) => textContent!.trim())).toEqual(['Ann', 'Bob'])
  await pressIn('ArrowDown')
  await pressIn('Enter')
  expect(send).not.toHaveBeenCalled()
  expect(stagingOf(chat).of('!r')).toMatchObject({caption: 'look @Bob ', mentions: [{userId: '@Bob:x', text: '@Bob'}]})
  expect(options()).toEqual([])
  await pressIn('Enter')
  expect(send, 'the second of a double Enter').not.toHaveBeenCalled()
  await pressIn('x')
  await pressIn('Enter')
  expect(send).toHaveBeenCalledWith('!r', expect.objectContaining({caption: 'look @Bob', mentions: [{userId: '@Bob:x', text: '@Bob'}]}))
})

it('Escape puts away what’s offered in a caption, and only the next one is for the files', async () => {
  await open({more: people})
  await write('@')
  expect(await pressIn('Escape')).toBe(true)
  expect(await pressIn('Escape', {repeat: true}), 'while it’s held down').toBe(true)
  expect(options()).toEqual([])
  expect(await pressIn('Escape')).toBe(false)
})

it('puts away what’s offered before the files, also when Escape isn’t pressed in the caption', async () => {
  const {chat} = await open({more: people})
  await write('@')
  const cancel = () => act(async () => void page.querySelector('dialog')!.dispatchEvent(new Event('cancel', {cancelable: true})))
  await cancel()
  const held = new KeyboardEvent('keydown', {key: 'Escape', repeat: true, bubbles: true, cancelable: true})
  await act(async () => void button('Send').dispatchEvent(held))
  expect(held.defaultPrevented, 'while it’s held down, wherever the focus is').toBe(true)
  expect([options().length, stagingOf(chat).of('!r').items.length]).toEqual([0, 1])
  await cancel()
  expect(stagingOf(chat).of('!r').items).toEqual([])
})

it('offers nothing for the next files until someone goes to their caption', async () => {
  const {chat} = await open({more: people})
  await write('hello @bo')
  await act(async () => stagingOf(chat).clear('!r'))
  await act(async () => void stagingOf(chat).add('!r', [new File(['x'], 'b.mp4')], {body: 'hello @bo'}))
  expect([captionBox().value, options()]).toEqual(['hello @bo', []])
})

it('a tap in the caption keeps no other from working', async () => {
  const {chat} = await open({more: people})
  await act(async () => click(captionBox()))
  await act(async () => click(button('Cancel')))
  expect(stagingOf(chat).of('!r').items).toEqual([])
})

it('offers nothing while the caption goes out, and Escape is for the files then', async () => {
  await open({more: people})
  await write('@')
  await act(async () => click(button('Send')))
  expect(options()).toEqual([])
  expect(await pressIn('Escape')).toBe(false)
})

it('leaves a caption that goes out as it is, also if something in it was about to be replaced', async () => {
  const party = composerSuggestersFacet.of({id: 'party', trigger: /:party:$/, suggest: async () => [{id: 'party', label: 'Party', text: 'PARTY', atOnce: true}]})
  const {chat} = await open({more: party})
  await write('a :party:')
  await act(async () => click(button('Send')))
  await pass(10)
  expect(stagingOf(chat).of('!r').caption).toBe('a :party:')
  await act(async () => stagingOf(chat).clear('!r'))
})

it('a second tap on a name doesn’t hit what was under it', async () => {
  const {chat} = await open({more: people})
  await write('@')
  await act(async () => options()[1].click())
  await act(async () => button('Cancel').click()) // at the same point, as far as jsdom knows
  expect(stagingOf(chat).of('!r')).toMatchObject({caption: '@Bob ', items: [{}]})
  await pass(2000) // or it would drop taps in the next test
})

it.each<[string, (find: (selector: string) => Element) => EventTarget, 'the room' | 'the thread']>([
  ['pasted in the room', find => find('.conversation p'), 'the room'],
  ['pasted in the thread beside it', find => find('.thread p'), 'the thread'],
  ['pasted outside both, as over a picture from the thread', () => document, 'the thread'],
  ['pasted outside while a page is over the thread', find => { find('.thread').toggleAttribute('inert', true); return document }, 'the room'],
])('a file that’s %s goes to where that was meant', async (_, where, to) => {
  const staged: string[] = []
  const chatOf = (name: string) => standIn({
    roomSettings: {mentionsEveryone: () => false}, people: {inRoom: async () => []}, attachments: {refusal: async () => null, smallerPhotos: async () => null, send: async () => {}, location: {look: async () => 'none', isKept: async () => false, keep: async () => {}}},
    threads: {here: name === 'the room' ? null : '$t'},
  })
  const [room, thread] = ['the room', 'the thread'].map(chatOf)
  const runtime = resolveFacetRuntimeSync([])
  await act(async () => root.render(<>
    <section className="conversation"><p>said</p><AppProvider chat={room} runtime={runtime}><Attach roomId="!r" /></AppProvider></section>
    <section className="thread"><p>replied</p><AppProvider chat={thread} runtime={runtime}><Attach roomId="!r" /></AppProvider></section>
  </>))
  const files = [new File(['x'], 'pasted.txt', {type: 'text/plain'})]
  const paste = Object.defineProperty(new Event('paste', {bubbles: true, cancelable: true}), 'clipboardData', {value: {types: ['Files'], files, items: files.map(file => ({kind: 'file', getAsFile: () => file}))}})
  await act(async () => void where(selector => page.querySelector(selector)!).dispatchEvent(paste))
  for (const [name, chat] of [['the room', room], ['the thread', thread]] as const) if (stagingOf(chat).of('!r').items.length) staged.push(name)
  expect(staged).toEqual([to])
})
