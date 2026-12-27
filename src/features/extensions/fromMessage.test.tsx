import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {messageExtrasFacet, screensFacet} from '@/app/extensionPoints'
import {createExtensions} from '@/app/extensions/running'
import type {ChatApi, Identity, Message} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {extensionsFeature} from './index'

const runtime = resolveFacetRuntimeSync(extensionsFeature)
const InMessage = runtime.read(messageExtrasFacet).find(({id}) => id === 'extension-in-message')!.Component
const Page = runtime.read(screensFacet)[0].Component
const CODE = '/** @name Quiet */\nexport default () => []\n// End'
const block = (code: string) => `\`\`\`\n${code}\n\`\`\``

let page: HTMLElement
let root: Root
let extensions: ReturnType<typeof createExtensions>
let encrypted: boolean
let trust: Identity['trust'] | null
const settle = () => act(() => new Promise(resolve => setTimeout(resolve)))
const button = (name: string) => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)
/** Until what it does is done: a button can't be pressed meanwhile. */
const press = async (name: string) => {
  const pressed = button(name)!
  await act(async () => pressed.click())
  await vi.waitFor(async () => {
    await settle()
    expect(pressed.isConnected && pressed.disabled).toBe(false)
  })
}
/** The hash of the code is made on another thread, so nobody knows how many turns that takes. */
const turnOn = async () => {
  await press('Turn on')
  await vi.waitFor(async () => {
    await settle()
    expect(button('Turn on')).toBeUndefined()
  })
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  ;[encrypted, trust] = [true, 'verified']
  extensions = createExtensions({runtime, userId: '@me:x', safe: false, load: async () => ({default: () => []})})
  page = document.body.appendChild(document.createElement('main'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  extensions.dispose()
  page.remove()
  location.hash = ''
  vi.unstubAllGlobals()
})
const keepCopies = () => {
  const kept = new Map<string, string>()
  vi.stubGlobal('caches', {open: async () => ({put: async (key: string, value: Response) => void kept.set(key, await value.text()), match: async (key: string) => (kept.has(key) ? new Response(kept.get(key)) : undefined), delete: async (key: string) => kept.delete(key)})})
}
const type = (code: string) => act(async () => {
  const field = page.querySelector('textarea')!
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, code)
  field.dispatchEvent(new Event('input', {bubbles: true}))
})
/** Draws the message, and after its button the page about the code, up to where it can be turned on. */
const show = async (body: string, over: Partial<Message> = {}) => {
  const chat = {
    subscribe: () => () => {}, version: () => 0, rooms: () => [], room: () => ({encrypted}), drafts: createDevice().reopen(), ownExtensions: {list: () => null},
    identities: {of: () => trust && {trust, unconfirmed: []}, look: vi.fn(async () => ({}))},
  } as unknown as ChatApi
  const message = {id: '1', roomId: '!a:x', senderId: '@claude:x', senderName: 'Claude', mine: false, trustIssue: null, body, ...over} as Message
  const draw = (what: React.ReactNode) => act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}>{what}</AppProvider>))
  await draw(<InMessage message={message} />)
  if (!button('Look at this extension')) return null
  await press('Look at this extension')
  await draw(<Page argument={null} />)
  await settle()
  await press('Next')
  return page
}

it('shows what the message says besides, such as who asked for it, apart from achat’s own words', async () => {
  const shown = (await show(`│ Here it is:\n${block(CODE).replace(/^/gm, '│ ')}\n@ann:x asked for this extension.`))!
  const claims = [...shown.querySelectorAll('figure.claim')].map(({textContent}) => textContent)
  expect(claims).toContain('What else that message says@ann:x asked for this extension.')
  expect(shown.querySelector('pre')!.textContent!.trim()).toBe(CODE)
})

it('says in an encrypted conversation that whoever sent it isn’t verified', async () => {
  const warns = async (now: typeof trust, over: Partial<Message> = {}, isEncrypted = true) => {
    ;[trust, encrypted] = [now, isEncrypted]
    return (await show(block(CODE), over))!.textContent!.includes('You haven’t verified Claude.')
  }
  expect([await warns('unverified'), await warns('none'), await warns(null)]).toEqual([true, true, true])
  expect([await warns('verified'), await warns('unverified', {mine: true}), await warns('unverified', {}, false)]).toEqual([false, false, false])
})

it('has the sender’s id on a line of its own, where no name can pass for it', async () => {
  const shown = (await show(block(CODE), {senderName: 'Claude (@claude:x)', senderId: '@evil:x'}))!
  const from = [...shown.querySelectorAll('figure.claim')].find(({textContent}) => textContent?.startsWith('From a message of'))!
  expect([from.querySelector('blockquote')!.firstChild!.textContent, from.querySelector('small')!.textContent]).toEqual(['Claude (@claude:x)', '@evil:x'])
})

it('goes on saying whose it was once it’s added', async () => {
  keepCopies()
  await show(block(CODE), {senderName: 'Ann', senderId: '@ann:x'})
  await turnOn()
  const ofOne = () => [...button('Send it to somebody')!.closest('section')!.querySelectorAll('figure.claim')].map(({textContent}) => textContent).filter(words => words!.includes('message of'))
  expect(ofOne()).toEqual(['From a message ofAnn@ann:x'])
  expect(page.textContent).not.toContain('couldn’t tell whether they really sent it')
  encrypted = false
  await show(block(CODE), {senderName: 'Ann', senderId: '@ann:x'})
  await turnOn()
  expect(page.textContent).toContain('couldn’t tell whether they really sent it')
  await act(async () => extensions.own.put({name: 'Quiet', source: CODE, rooms: null}, extensions.own.list()[0].id))
  await settle()
  expect(ofOne(), 'typed by oneself').toEqual([])
})

it.each<[string, Identity['trust'] | null, Partial<Message>, boolean]>([
  ['verified', 'verified', {}, false], ['oneself', null, {mine: true}, false],
  ['not verified', 'unverified', {}, true], ['without keys', 'none', {}, true], ['not known yet', null, {}, true],
  ['verified, but the message has a warning', 'verified', {trustIssue: {text: 'Not encrypted', level: 'warning'}}, true],
])('goes on saying whether it’s sure who sent it, for somebody %s', async (_, now, over, isInDoubt) => {
  keepCopies()
  trust = now
  await show(block(CODE), over)
  await turnOn()
  expect(button('Send it to somebody')).toBeDefined()
  expect(page.textContent!.includes('couldn’t tell whether they really sent it')).toBe(isInDoubt)
})

it('remembers whether the code was changed, and no half of a character in a long name, which the engine wouldn’t save', async () => {
  keepCopies()
  await show(block(CODE), {senderName: `${'a'.repeat(59)}👍👍`})
  await turnOn()
  expect(extensions.own.list()[0].from).toEqual({id: '@claude:x', name: `${'a'.repeat(59)}👍`, isChanged: false, isSure: true})
  await show(block(CODE))
  await press('Back')
  await type(`${CODE}\n// mine`)
  await press('Next')
  await turnOn()
  expect(extensions.own.list()[0].from).toMatchObject({name: 'Claude', isChanged: true})
})

it('says that a new version is from somebody else than the one it’s for, but not that it’s from the same person', async () => {
  keepCopies()
  await show(block(CODE), {senderName: 'Ann', senderId: '@ann:x'})
  await turnOn()
  await show(block(CODE.replace('[]', '[1]')), {senderName: 'Ann (new phone)', senderId: '@ann:x'})
  expect(page.textContent).toContain('This takes the place of “Quiet”')
  expect(page.textContent).not.toContain('from somebody else')
  await show(block(CODE.replace('[]', '[2]')), {senderName: 'Ann', senderId: '@evil:x'})
  const warning = [...page.querySelectorAll('p')].find(({textContent}) => textContent!.includes('from somebody else'))!
  expect([warning.textContent, warning.querySelector('small')!.textContent]).toEqual(['This new version is from somebody else. The one you have is from Ann @ann:x', '@ann:x'])
  await show(block(CODE.replace('[]', '[3]')), {senderName: 'Me', senderId: '@me:x', mine: true})
  expect(page.textContent, 'that’s no warning about oneself').not.toContain('from somebody else')
  await act(async () => extensions.own.put({name: 'Quiet', source: CODE, rooms: null}, extensions.own.list()[0].id))
  await show(block(CODE.replace('[]', '[4]')), {senderName: 'Ann', senderId: '@ann:x'})
  expect(page.textContent, 'written by oneself').toContain('This new version is from somebody else. The one you have isn’t from a message of theirs')
})

const LONG = `/** @name Quiet */\nexport default ({messageExtrasFacet}) => [\n${Array.from({length: 9}, (_, i) => `  messageExtrasFacet.of({id: 'part-${i}'}),`).join('\n')}\n]\n// End`
it.each([
  ['other code in its place', `/** @name Quiet */\nexport default ({actionsFacet}) => [\n  actionsFacet.of({id: 'loud'}),\n]\n// End`, false],
  ['other lines around', LONG.replaceAll('  ', '\t').replace('// End', `${'// a note of mine\n'.repeat(40)}// End`), true],
  ['one line of it gone', LONG.replace(/.*part-3.*\n/, ''), true],
])('says whose it was after changes only while much of it is left: %s', async (_, changed, isTheirs) => {
  keepCopies()
  await show(block(LONG), {senderName: 'Ann', senderId: '@ann:x'})
  await press('Back')
  await type(changed)
  await press('Next')
  expect(page.textContent!.includes('You changed what was in a message of')).toBe(isTheirs)
  await turnOn()
  expect(extensions.own.list()[0].from).toEqual(isTheirs ? {id: '@ann:x', name: 'Ann', isChanged: true, isSure: true} : null)
})

it('takes a small change to code on one line for a small one', async () => {
  const line = `/** @name Quiet */ export default () => [${'"x",'.repeat(50)}]`
  await show(block(`${line}\n// End`), {senderName: 'Ann', senderId: '@ann:x'})
  await press('Back')
  await type(`${line.replace('"x"', '"y"')}\n// End`)
  await press('Next')
  expect(page.textContent).toContain('You changed what was in a message of')
})

it('offers nothing where a message has several, because nobody could tell which one is meant', async () => {
  expect(await show(`${block(CODE)}\nor\n${block(CODE.replace('Quiet', 'Loud'))}`)).toBeNull()
})
