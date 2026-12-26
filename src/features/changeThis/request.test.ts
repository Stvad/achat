import {expect, it} from 'vitest'
import {readRoute} from '@/app/route'
import {pageOf, placeOf, requestFor} from './request'

const draw = (html: string) => {
  const page = document.createElement('div')
  page.innerHTML = html
  return page
}

it('says where something is, by the names in the stylesheets, and nothing that’s written there', () => {
  const page = draw(`<main><div class="room"><li class="message mine" data-id="$secret" title="Ann">
    <div class="bubble"><span class="sender">Ann</span><button class="chip Weird_Name @ann:x" aria-label="Ann reacted"><svg><path d=""/></svg>👍 2</button></div></li></div></main>`)
  expect(placeOf(page.querySelector('path')!)).toBe('div.room > li.message.mine > div.bubble > button.chip > svg')
  expect(placeOf(page.querySelector('.sender')!)).toBe('div.room > li.message.mine > div.bubble > span.sender')
  expect(placeOf(draw('<p>secret</p>').querySelector('p')!)).toBe('p')
})

it.each([
  ['#/', 'the list of conversations'], ['#/room/!secret:x', 'a conversation'], ['#/room/!secret:x/thread/$secret', 'a thread'],
  ['#/room/!secret:x/remind/$secret', 'a conversation, its page “remind”'], ['#/screen/new/secret', 'the list of conversations, the page “new”'],
])('names the page %s without what it’s about', (hash, name) => expect(pageOf(readRoute(hash))).toBe(name))

it('asks for an extension, unless it’s for everyone', () => {
  const wish = {words: ' hide these ', place: 'p', page: 'a thread'}
  expect(requestFor({...wish, whom: 'me'}, 'abc')).toBe('@Claude Please change this only for me: hide these\n\nI pointed at `p` in a thread, in version abc of achat.\n\nAnswer with an extension.')
  expect(requestFor({...wish, whom: 'room'}, 'abc')).toContain('Answer with an extension.')
  expect(requestFor({...wish, whom: 'everyone'}, 'abc')).not.toContain('extension')
})
