import {expect, it, vi} from 'vitest'
import {readRoute} from '@/app/route'
import {extensionsIn} from '../../../shared/extension'
import {toOutgoing} from '../../../shared/markdown'
import {ownNames, pageOf, placeOf, requestFor, suggestionFor} from './request'

const draw = (html: string) => {
  const page = document.createElement('div')
  page.innerHTML = html
  return page
}

const known = new Set(['room', 'message', 'mine', 'bubble', 'sender', 'chip', 'remind', 'new'])

it('says where something is, by the names in the stylesheets, and nothing that’s written there', () => {
  const page = draw(`<main><div class="room"><li class="message mine" data-id="$secret" title="Ann">
    <div class="bubble"><span class="sender">Ann</span><button class="chip note-for-ann @ann:x" aria-label="Ann reacted"><svg><path d=""/></svg>👍 2</button></div></li></div></main>`)
  expect(placeOf(page.querySelector('path')!, known, new Set())).toBe('div.room > li.message.mine > div.bubble > button.chip > svg')
  expect(placeOf(page.querySelector('.sender')!, known, new Set())).toBe('div.room > li.message.mine > div.bubble > span.sender')
  expect(placeOf(draw('<p>secret</p>').querySelector('p')!, known, new Set())).toBe('p')
})

it('names an action by its id, if achat knows it', () => {
  const page = draw('<div class="room"><dialog class="sheet"><ul><li><button data-action="remind">Remind me</button></li><li><button data-action="about-ann"><kbd>A</kbd></button></li></ul></dialog></div>')
  const [remind, other] = page.querySelectorAll('button')
  expect(placeOf(remind, known, new Set(['remind']))).toBe('div.room > button[data-action=remind]')
  expect(placeOf(other.firstElementChild!, known, new Set(['remind']))).toBe('div.room > kbd')
})

it.each([
  ['#/', 'the list of conversations'], ['#/room/!secret:x', 'a conversation'], ['#/room/!secret:x/thread/$secret', 'a thread'],
  ['#/room/!secret:x/remind/$secret', 'a conversation, its page “remind”'], ['#/screen/new/secret', 'the list of conversations, the page “new”'], ['#/screen/secret', 'the list of conversations'], ['#/room/!secret:x/secret', 'a conversation'],
])('names the page %s without what it’s about', (hash, name) => expect(pageOf(readRoute(hash), known)).toBe(name))

it('takes the names from the stylesheets', () => {
  const sheet = new CSSStyleSheet()
  sheet.replaceSync('.room > .bar, .chip:hover { color: red } @media (min-width: 1px) { .wide { margin: .5rem } }')
  expect([...ownNames([sheet])]).toEqual(expect.arrayContaining(['room', 'bar', 'chip', 'wide']))
})

it('takes no names that an extension made up, for its elements or in a style of its own', () => {
  const page = draw('<div class="room"><ann-smith class="chip about-ann"></ann-smith></div>')
  expect(placeOf(page.querySelector('ann-smith')!, known, new Set())).toBe('div.room > element.chip')
  expect(placeOf(document.createElementNS('ann:x', 'ann'), known, new Set())).toBe('element')
  expect(placeOf(draw('<ann></ann>').firstElementChild!, known, new Set())).toBe('element')
  const style = document.head.appendChild(document.createElement('style'))
  style.textContent = '.about-ann {}'
  vi.stubEnv('DEV', false)
  expect([...ownNames()]).not.toContain('about-ann')
  vi.unstubAllEnvs()
  style.remove()
})

it('asks for an extension, unless it’s for everyone', () => {
  const wish = {words: ' hide these ', place: 'p', page: 'a thread'}
  expect(requestFor({...wish, whom: 'me'}, 'abc')).toBe('@Claude Please change this only for me. Answer with an extension.\n\nI pointed at `p` in a thread, in version abc of achat.\n\nhide these')
  expect(requestFor({...wish, whom: 'room'}, 'abc')).toContain('Answer with an extension.')
  expect(requestFor({...wish, whom: 'everyone'}, 'abc')).toBe('@Claude Please change this for everyone.\n\nI pointed at `p` in a thread, in version abc of achat.\n\nhide these')
})

it('sends the code of an extension along with what should be different', () => {
  const source = '/** @name Cake */\nexport default () => [`\n```\n`]\n'
  const {text: request, source: beside} = suggestionFor({words: ' a pie ', source})
  expect(beside).toBeUndefined()
  expect(request).toMatch(/^@Claude Please change this extension of a conversation\. Answer with an extension\.\n\na pie\n\n/)
  expect(extensionsIn(request)).toEqual([`${source}// End\n`])
})

it('keeps that code in its block, whatever the person wrote before it', () => {
  const source = '/** @name Cake */\n```\n// @room\n// End\n'
  const {text: request} = suggestionFor({words: 'it says\n```\nfoo', source})
  expect(toOutgoing({body: request}).mentions_room).toBe(false)
  expect(extensionsIn(request)).toEqual([source])
})

it.each([['is longer than what Claude can send back in words', 'x'.repeat(18_000), 'a pie'], ['takes more room than it seems', 'あ'.repeat(17_000), 'a pie'], ['doesn’t fit beside the words', 'x'.repeat(17_000), 'pie '.repeat(1000).trim()]])('leaves code for a file that %s', (_, more, words) => {
  const source = `/** @name Cake */${more}`
  expect(suggestionFor({words, source})).toEqual({text: `@Claude Please change this extension of a conversation. Answer with an extension.\n\n${words}`, source})
})
