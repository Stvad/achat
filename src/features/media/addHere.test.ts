import {expect, it, vi} from 'vitest'
import {composersOf} from '@/app/context'
import {actionsFacet, type OpenRoomAction, type Place} from '@/app/extensionPoints'
import type {ChatApi, Message, PlaceIn} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {mediaFeature} from '.'
import {addHere, carryFiles, takeAllBack, takeBack} from './addHere'
import {stagingOf} from './staging'

/** As `chat.threads.in` has them. */
const threadDrafts = (drafts: ChatApi['drafts']): ChatApi['drafts'] => {
  const END = ' $thread'
  return {...drafts, save: (part, place, value) => drafts.save(part, place + END, value),
    saved: part => new Map([...drafts.saved(part)].flatMap(([place, value]) => (place.endsWith(END) ? [[place.slice(0, -END.length), value]] : [])))}
}
const setUp = ({mayWrite = true, replaced = false, device = createDevice(), look = (): Promise<PlaceIn> => Promise.resolve('none'), send = async () => {}} = {}) => {
  const chat = standIn({room: () => ({replaced}), identities: {mayWrite: () => mayWrite}, attachments: {refusal: async () => null, location: {look, isKept: async () => false}, send}, drafts: device.reopen()})
  const inThread = {...chat, drafts: threadDrafts(chat.drafts)}
  Object.assign(chat, {threads: {in: () => inThread}})
  return {chat, inThread, composers: composersOf(chat), staged: () => stagingOf(chat).of('!a'), add: () => addHere(chat, '!a', [new File(['x'], 'one')])}
}
const mode = {id: 'x', label: 'x', message: {id: '1', roomId: '!a'} as Message}
const bob = {userId: '@bob:x', text: '@Bob'}

it.each([['a new message', null], ['an answer', mode]])('takes the words of %s along', (_, answering) => {
  const {composers, staged, add} = setUp()
  if (answering) composers.start('!a', answering)
  composers.setText('!a', '@Bob look')
  composers.mention('!a', bob)
  add()
  expect(staged()).toMatchObject({caption: '@Bob look', mentions: [bob]})
  expect(composers.read('!a')).toMatchObject({text: '', mentions: [], mode: answering})
  add()
  expect(staged().caption).toBe('@Bob look')
})

it('takes back whom the caption mentions, not somebody of the same name from words that were deleted', () => {
  const {chat, composers, staged, add} = setUp()
  composers.setText('!a', '@Bob ')
  composers.mention('!a', {userId: '@bob:old', text: '@Bob'})
  composers.setText('!a', '')
  add()
  stagingOf(chat).setCaption('!a', '@Bob look')
  stagingOf(chat).mention('!a', bob)
  stagingOf(chat).remove('!a', staged().items[0].id)
  takeBack(chat, '!a')
  expect(composers.read('!a')).toMatchObject({text: '@Bob look', mentions: [bob]})
})

it('leaves a change to a message alone', () => {
  const {composers, staged, add} = setUp()
  composers.setText('!a', 'my draft')
  composers.start('!a', {...mode, text: 'old words'})
  add()
  expect(staged().caption).toBe('')
  expect(composers.read('!a').text).toBe('old words')
})

/** Picks a file as soon as it's asked for one. */
const pressAttach = (chat: ChatApi) => {
  const picking = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
    Object.defineProperty(this, 'files', {value: [new File(['x'], 'one')]})
    this.onchange!(new Event('change'))
  })
  try {
    const {run} = resolveFacetRuntimeSync(mediaFeature).read(actionsFacet).find((action): action is OpenRoomAction => action.id === 'attach')!
    void run({chat, roomId: '!a'} as Place<'openRoom'>)
  } finally {
    picking.mockRestore()
  }
}

it('does the same by keys', () => {
  const {chat, composers, staged} = setUp()
  composers.setText('!a', 'look')
  pressAttach(chat)
  expect(staged().caption).toBe('look')
  expect(composers.read('!a').text).toBe('')
})

it('takes no files by keys while a warning stands in place of the text box, where nobody would see them', () => {
  const {chat, staged} = setUp({mayWrite: false})
  expect(() => pressAttach(chat)).toThrow('answer that warning')
  expect(staged().items).toEqual([])
})

it('takes no files by keys in a room that was replaced, where there’s no text box either', () => {
  const {chat, staged} = setUp({replaced: true})
  expect(() => pressAttach(chat)).toThrow('This chat is closed')
  expect(staged().items).toEqual([])
})

it('takes files along to the room where a chat goes on, with what’s written under them, also after achat closed', async () => {
  const device = createDevice()
  const before = setUp({device})
  await stagingOf(before.chat).add('!a', [new File(['x'], 'one'), new File(['y'], 'two')], {body: '@Bob look', mentions: [bob]})
  const {chat} = setUp({device})
  const names = (roomId: string) => stagingOf(chat).of(roomId).items.map(({file}) => file.name)
  const carried = carryFiles({chat, roomId: '!a'}, {chat, roomId: '!new'})
  await Promise.all([carried, carryFiles({chat, roomId: '!a'}, {chat, roomId: '!new'})]) // a second tap
  expect([names('!a'), names('!new')]).toEqual([[], ['one', 'two']])
  expect([stagingOf(chat).of('!a').caption, stagingOf(chat).of('!new')]).toMatchObject(['', {caption: '@Bob look', mentions: [bob]}])
  expect([...chat.drafts.files.places()]).toEqual(['!new'])
})

it('takes along files that are still being looked through after Send, and sends them nowhere', async () => {
  const send = vi.fn()
  const {chat} = setUp({send, look: () => new Promise(() => {})})
  await stagingOf(chat).add('!a', [new File(['x'], 'one')])
  void stagingOf(chat).send('!a')
  await carryFiles({chat, roomId: '!a'}, {chat, roomId: '!new'})
  expect([stagingOf(chat).of('!a').items, stagingOf(chat).of('!new').items.length]).toEqual([[], 1])
  expect(send).not.toHaveBeenCalled()
})

it('takes along what’s left of files that couldn’t be kept: the words that were typed for them', async () => {
  const {chat, composers} = setUp()
  await stagingOf(chat).loaded
  stagingOf(chat).setCaption('!a', 'about the lake')
  await carryFiles({chat, roomId: '!a'}, {chat, roomId: '!new'})
  expect([composers.read('!a').text, composers.read('!new').text, stagingOf(chat).of('!a').caption]).toEqual(['', 'about the lake', ''])
})

it('puts words whose files weren’t kept back in the text box at the start, without anyone opening the room or the thread', async () => {
  const device = createDevice()
  const before = setUp({device})
  before.chat.drafts.save('caption', '!a', 'about the lake')
  before.chat.drafts.save('caption', '!a $thread', 'in a thread')
  const {chat, composers, inThread} = setUp({device})
  takeAllBack(chat)
  await vi.waitFor(() => expect([composers.read('!a').text, composers.in('$thread').read('!a').text]).toEqual(['about the lake', 'in a thread']))
  expect([...composers.rooms()]).toEqual(['!a'])
  expect([...chat.drafts.saved('caption')]).toEqual([])
  expect(composers.read('!a $thread').text, 'once, also when somebody opens the thread').toBe('in a thread')
  expect(stagingOf(inThread).of('!a').caption).toBe('')
})

it('takes the sizes chosen for files along to where they go, unless others wait there', async () => {
  const [here, there, busy] = [setUp(), setUp(), setUp()]
  here.add()
  const from = stagingOf(here.chat)
  from.setSize('!a', '1080')
  from.setPhotoSize('!a', 'original')
  busy.add()
  await carryFiles({chat: here.chat, roomId: '!a'}, {chat: there.chat, roomId: '!a'})
  expect(there.staged()).toMatchObject({size: '1080', photoSize: 'original', items: [{}]})
  await carryFiles({chat: there.chat, roomId: '!a'}, {chat: busy.chat, roomId: '!a'})
  expect(busy.staged()).toMatchObject({size: '720', photoSize: 'high', items: [{}, {}]})
})
