import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ComposerSuggester, ComposerSuggestion} from '@/app/extensionPoints'
import type {ChatApi} from '@/chat/api'

let hasKeyboard: boolean
let suggester: ComposerSuggester
beforeEach(async () => {
  hasKeyboard = true
  vi.stubGlobal('matchMedia', () => ({get matches() { return hasKeyboard }}))
  vi.resetModules()
  suggester = (await import('.')).emojiSuggester
})
afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

const chatWith = (frequent: () => Promise<readonly string[]>, recent: readonly string[] | null = null) => ({reactions: {frequent, recent: () => recent}}) as unknown as ChatApi
const nobody = chatWith(async () => [])
const offers = async (text: string, chat = nobody): Promise<readonly ComposerSuggestion[]> => {
  const match = suggester.trigger.exec(text)
  return match ? suggester.suggest(match, '!r', chat) : []
}
/** What the text becomes with the first one. */
const taking = async (text: string) => {
  const [first] = await offers(text)
  return first && text.slice(0, suggester.trigger.exec(text)!.index) + first.text
}

it('offers emoji after a colon and two letters', async () => {
  expect(await taking('we did it :tada')).toBe('we did it 🎉')
  expect((await offers(':tad'))[0]).toEqual({id: '🎉', label: '🎉', detail: ':tada:', text: '🎉'})
  expect(await taking('done :+1')).toBe('done 👍')
  expect(await taking('one\n:tada')).toBe('one\n🎉')
  for (const before of ['(', '**', '🎉', '❤️', '👍🏽', '🇩🇪', '1️⃣', '🏴󠁧󠁢󠁥󠁮󠁧󠁿']) expect(await taking(`${before}:tada`), before).toBe(`${before}🎉`)
  for (const text of [':', ':D', ':P', ' :t', ':)', ':-D', ':-P', ':-o', ':-3', ':--', ':__', ':-/', '| :--', '| :---', 'name?:string', 'f():string']) expect(await offers(text), text).toEqual([])
})

it.each(['10:30', 'at 10:ta', 'https://tada', 'https://x.org/(:tada', 'https://x.org/🎉:tada', 'localhost:tada', 'std::tada', 'note:tada', 'at 9 :30', 'für:tada', 'x_:tada', ':täda'])('leaves “%s” alone', async text => {
  expect(await offers(text)).toEqual([])
  expect(await offers(`${text}:`)).toEqual([])
})

it('takes a name written to its end by itself', async () => {
  expect(await offers('yes :tada:')).toEqual([{id: '🎉', label: '🎉', detail: ':tada:', text: '🎉', atOnce: true}])
  expect(await taking('no :x:')).toBe('no ❌')
  for (const before of ['yes!', 'so…', '“', '[', '🎉']) expect(await taking(`${before}:tada:`), before).toBe(`${before}🎉`)
  for (const text of [':tad:', '| :---:', ':30:', '::tada:', ':tada::', 'a:tada:']) expect(await offers(text), text).toEqual([])
})

it('leaves code alone', async () => {
  for (const code of ['`:tada', 'see `a :tada', '```\n:tada', '```js\nlet a = {\n  b :tada']) for (const end of ['', ':']) expect(await offers(code + end), code + end).toEqual([])
  expect(await taking('`a` :tada')).toBe('`a` 🎉')
  expect(await taking('```\na\n```\n:tada')).toBe('```\na\n```\n🎉')
})

it('gives them in the tone that was chosen', async () => {
  localStorage.setItem('achat.skin-tone', '3')
  expect(await taking(':wave')).toBe('👋🏽')
  expect(await taking(':wave:')).toBe('👋🏽')
})

it('has those used most first, and never waits to hear which they are', async () => {
  expect((await offers(':hear', chatWith(() => new Promise(() => {}), ['💙'])))[0].text).toBe('💙')
  expect((await offers(':hear', chatWith(async () => { throw new Error('offline') })))[0].text).toBe('❤️')
  expect((await offers(':hear', chatWith(async () => { throw new Error('offline') }, ['💙'])))[0].text).toBe('💙')
})

it('asks which they are once after each reaction, and not for each letter', async () => {
  let [recent, asked] = [['💙'], 0]
  const chat = {reactions: {recent: () => recent, frequent: async () => { asked++; return recent[0] === '💙' ? ['💚'] : ['💛'] }}} as unknown as ChatApi
  const first = async () => (await offers(':hear', chat))[0].text
  expect([await first(), await first(), await first(), asked]).toEqual(['💙', '💚', '💚', 1])
  recent = ['💛', '💙']
  expect([await first(), await first(), asked]).toEqual(['💚', '💛', 2])
})

it('has those before the rest that most people use, for someone who hasn’t used any', async () => {
  expect((await offers(':he'))[0].text).toBe('❤️')
})

it('offers none where the only keyboard is on the screen, because that has emoji', async () => {
  hasKeyboard = false
  expect(await offers(':tada')).toEqual([])
  expect(await offers(':tada:')).toEqual([])
})
