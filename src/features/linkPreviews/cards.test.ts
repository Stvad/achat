import {beforeEach, expect, it, vi} from 'vitest'
import {createDevice} from '@/chat/drafts.testing'
import {linkIn} from '@/chat/ownLinkPreviews'
import {createCards, isComplete} from './cards'
import type {Found} from './readLinks'
import {SITES} from './sites'

const [ROOM, LINK] = ['!r', 'https://example.org/post']
const WORDS = {words: {title: 'A post', description: 'About it'}}
const PICTURE = {picture: new Blob(['small'], {type: 'image/jpeg'})}

let device: ReturnType<typeof createDevice>
let isOn: boolean
beforeEach(() => {
  device = createDevice()
  isOn = true
})
/** achat, started on that device. */
const open = () => {
  const asked: {address: string; tell: (found: Found) => void}[] = []
  const uploadPicture = vi.fn<(roomId: string, picture: Blob) => Promise<string>>(async () => 'mxc://achat.invalid/1')
  const cards = createCards({drafts: device.reopen(), linkPreviews: {linkIn, uploadPicture}}, {isOn: () => isOn, look: async ({address}, tell) => void asked.push({address, tell})})
  const see = (text: string, room = ROOM) => cards.see(room, text, SITES)
  return {...cards, see, asked, uploadPicture}
}
const moment = () => new Promise(resolve => setTimeout(resolve))

it.each([
  ['', 'https://example.org/post', true],
  ['look ', 'look https://example.org/post', true],
  ['look  now', 'look https://example.org/post now', true],
  ['https://example.org/pos', 'https://example.org/post', false],
  ['https://', 'https://example.org/post', false],
  ['https://example.org/post', 'https://example.org/post ', true],
  ['https://example.org/post.', 'https://example.org/post. ', true],
  ['https://example.org/post', 'https://example.org/post.', false],
])('goes from %j to %j: %s', (before, now, is) => {
  expect(isComplete(before, now, LINK)).toBe(is)
})

it('asks once for a link that’s complete, never for what’s being typed', () => {
  const {see, asked} = open()
  const typed = `look ${LINK} and`
  for (let end = 1; end <= typed.length; end++) see(typed.slice(0, end))
  expect(asked.map(({address}) => address)).toEqual([LINK])
})

it('shows what it learns, and sends it with its picture once that’s on the server', async () => {
  const {see, asked, current, send, uploadPicture} = open()
  see(LINK)
  expect([current(ROOM), send(ROOM, LINK)]).toEqual([null, undefined])
  asked[0].tell(WORDS)
  expect(current(ROOM)).toMatchObject({link: LINK, title: 'A post', description: 'About it', picture: null})
  asked[0].tell(PICTURE)
  expect(current(ROOM)?.picture).toBe(PICTURE.picture)
  expect(send(ROOM, LINK), 'nothing waits').toEqual({url: LINK, title: 'A post', description: 'About it', picture: null})
  expect(uploadPicture).toHaveBeenCalledExactlyOnceWith(ROOM, PICTURE.picture)
  await moment()
  expect(send(ROOM, `${LINK} .`)).toEqual({url: LINK, title: 'A post', description: 'About it', picture: 'mxc://achat.invalid/1'})
  expect(send(ROOM, 'other words')).toBeUndefined()
})

it('makes the words as short and plain as those that arrive', () => {
  const {see, asked, current} = open()
  see(LINK)
  asked[0].tell({words: {title: ` A\n\u202Epost ${'x'.repeat(900)}`, description: ''}})
  expect(current(ROOM)!.title).toMatch(/^A post x{50,200}…$/)
})

it('takes it away for that link in that draft, and tells other apps', () => {
  const {see, asked, current, remove, send} = open()
  see(LINK)
  asked[0].tell(WORDS)
  remove(ROOM)
  see(`${LINK} more`)
  asked[0].tell(PICTURE)
  expect([current(ROOM), send(ROOM, `${LINK} more`), asked.length]).toEqual([null, null, 1])
  const again = open()
  again.see(`${LINK} more`)
  expect([again.current(ROOM), again.send(ROOM, `${LINK} more`), again.asked.length], 'after a restart').toEqual([null, null, 0])
  see('')
  see(LINK)
  expect(asked, 'in another one it’s asked for').toHaveLength(2)
})

it('follows the link, and what comes late for another one doesn’t count', () => {
  const {see, asked, current} = open()
  see(LINK)
  see('https://example.com/')
  asked[0].tell(WORDS)
  expect(current(ROOM)).toBeNull()
  asked[1].tell({words: {title: 'Another', description: ''}})
  expect(current(ROOM)).toMatchObject({link: 'https://example.com/', title: 'Another'})
  see('https://example.com/a')
  expect(current(ROOM)).toBeNull()
  expect(asked).toHaveLength(2)
})

it('is there again after achat was closed, without asking anew', async () => {
  const before = open()
  before.see(LINK)
  before.asked[0].tell(WORDS)
  before.asked[0].tell(PICTURE)
  await moment()
  const {see, asked, current, send, uploadPicture} = open()
  see(LINK)
  expect(current(ROOM)).toMatchObject({link: LINK, title: 'A post', description: 'About it'})
  expect(await current(ROOM)!.picture!.text()).toBe('small')
  await moment()
  expect([asked.length, uploadPicture.mock.calls.length, send(ROOM, LINK)?.picture]).toEqual([0, 1, 'mxc://achat.invalid/1'])
  see('')
  expect(device.reopen().saved('link-card').size).toBe(0)
})

it('comes back with words that didn’t get out', () => {
  const {see, asked, current, send, remove} = open()
  see(LINK)
  asked[0].tell(WORDS)
  send(ROOM, LINK)
  see('')
  expect(current(ROOM)).toBeNull()
  see(LINK)
  expect([current(ROOM)?.title, asked.length]).toEqual(['A post', 1])
  remove(ROOM)
  send(ROOM, LINK)
  see('')
  see(LINK)
  expect([current(ROOM), send(ROOM, LINK)]).toEqual([null, null])
})

it('does nothing once it’s turned off', () => {
  const {see, asked, current, send} = open()
  see(LINK)
  asked[0].tell(WORDS)
  isOn = false
  expect([current(ROOM), send(ROOM, LINK)]).toEqual([null, undefined])
  see('')
  see(LINK)
  expect(asked).toHaveLength(1)
})

it('keeps the boxes of different chats apart', () => {
  const {see, asked, current} = open()
  see(LINK)
  see('hm', '!other')
  asked[0].tell(WORDS)
  expect([current(ROOM)?.title, current('!other')]).toEqual(['A post', null])
})

it.each([null, 5, {}, {link: 'x', title: '', description: ''}, {link: LINK, title: 5, description: ''}])('copes with what another version has kept: %j', kept => {
  device.reopen().save('link-card', ROOM, kept)
  expect(open().current(ROOM)).toBeNull()
})
