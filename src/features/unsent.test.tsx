import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {AppProvider, composersOf} from '@/app/context'
import {noticesFacet, roomStatusFacet} from '@/app/extensionPoints'
import type {ChatApi, LostUpload, Message} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {createDevice} from '@/chat/drafts.testing'
import {stagingOf} from './media/staging'
import {isHidden} from './keptFile'
import {unsentFeature} from './unsent'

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

const message = (body: string, status: Message['status'], over: Partial<Message> = {}) => ({id: body, roomId: '!r', threadId: null, body, kind: 'm.text', content: {}, status, notSentBecause: null, ...over}) as Message
const show = async (messages: readonly Message[], outbox: object = {}, here: string | null = null, {isClosed = false, files = {}, uploads = {}, replaced = {tooLate: () => []}, media = async () => new Blob(['abc'], {type: 'image/jpeg'})}: {isClosed?: boolean; files?: object; uploads?: object; replaced?: object; media?: () => Promise<Blob>} = {}) => {
  const drafts = createDevice().reopen()
  const chat = standIn({
    room: () => ({replaced: isClosed}), replaced, media, uploads, attachments: {refusal: async () => null, smallerPhotos: async () => null, location: {look: async () => 'none'}}, drafts: {...drafts, files: {...drafts.files, ...files}},
    messages: () => messages, identities: {mayWrite: () => true}, threads: {here, of: vi.fn(async () => null)},
    outbox: {failed: () => messages.filter(({status}) => status === 'failed'), isHeldUp: () => messages.some(({status}) => status === 'sending'), canRetry: () => true, canDrop: () => true, refusedText: () => null, retry: vi.fn(async () => {}), drop: vi.fn(async () => {}), ...outbox},
  })
  const runtime = resolveFacetRuntimeSync(unsentFeature)
  const lines = runtime.read(roomStatusFacet)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}>{lines.map(({id, Component}) => <Component key={id} roomId="!r" />)}</AppProvider>))
  await act(async () => void vi.advanceTimersByTime(2000))
  return chat
}
const words = () => page.querySelector('p')?.textContent
const press = (name: string) => act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)!.click())

it('says above the text box what wasn’t sent, and what waits for it', async () => {
  await show([message('hike.mp4', 'failed'), message('look at this', 'sending')])
  expect(words()).toBe('“hike.mp4” wasn’t sent. What you wrote after it waits.')
  await show([message('hike.mp4', 'failed', {notSentBecause: 'This device isn’t verified yet'}), message('b', 'failed'), message('c', 'sent')])
  expect(words()).toBe('“hike.mp4” wasn’t sent: This device isn’t verified yet. Nor was one more.')
  await show([message('a', 'failed'), message('b', 'failed'), message('c', 'failed')])
  expect(words()).toBe('“a” wasn’t sent. Nor were 2 more.')
})

it('doesn’t name a photo or video that was hidden', async () => {
  const hiddenAs = (filename: string) => ({attachment: {filename, spoiler: ''}}) as Partial<Message>
  await show([message('they-marry.jpg', 'failed', {...hiddenAs('they-marry.jpg'), kind: 'm.image'})])
  expect(words()).toBe('“Hidden photo” wasn’t sent.')
  await show([message('they-marry.mp4', 'failed', {...hiddenAs('they-marry.mp4'), kind: 'm.video'})])
  expect(words()).toBe('“Hidden video” wasn’t sent.')
})

it('says where it was written if that’s elsewhere', async () => {
  const [inRoom, inThread] = [message('a', 'failed'), message('a', 'failed', {threadId: '$t'})]
  await show([inThread])
  expect(words()).toBe('“a” wasn’t sent in a thread.')
  await show([inThread], {}, '$t')
  expect(words()).toBe('“a” wasn’t sent.')
  await show([inRoom], {}, '$t')
  expect(words()).toBe('“a” wasn’t sent in the room.')
})

it('names a long text by its beginning', async () => {
  await show([message(`${'🗼'.repeat(59)}  and on and on`, 'failed')])
  expect(words()).toBe(`“${'🗼'.repeat(59)}…” wasn’t sent.`)
})

it('says nothing while everything goes out or goes on trying', async () => {
  await show([message('a', 'waiting'), message('b', 'sending'), message('c', 'sent')])
  expect(page.textContent).toBe('')
})

it('says that an upload keeps breaking off or failing, and can let it go', async () => {
  const film = message('hike.mp4', 'waiting')
  const stuck = (over: object) => ({uploads: {stuck: () => ({message: film, status: null, holdsUp: true, ...over})}})
  const {outbox} = await show([film], {}, null, stuck({}))
  expect(words()).toBe('“hike.mp4” wasn’t sent yet: The upload keeps breaking off. achat goes on trying while it’s open. A better connection or a smaller file may help. What you wrote after it waits.')
  vi.stubGlobal('confirm', () => true)
  await press('Don’t send')
  expect(outbox.drop).toHaveBeenCalledWith(film)
  const ask = vi.fn(() => false)
  vi.stubGlobal('confirm', ask)
  const {outbox: other} = await show([film], {}, null, stuck({message: message('hike.mp4', 'sending')}))
  await press('Don’t send')
  expect(ask, 'also about one that seems to be on its way').toHaveBeenCalledOnce()
  expect(other.drop).not.toHaveBeenCalled()
  await show([film], {}, null, stuck({status: 502, holdsUp: false}))
  expect(words()).toBe('“hike.mp4” wasn’t sent yet: The server can’t take it right now (error 502). achat goes on trying while it’s open.')
})

describe('a file that never got there although its message is out', () => {
  const place = {roomId: '!r', eventId: '$film', threadId: null, name: 'hike.mp4', caption: null}
  const lost = (over: Partial<LostUpload> = {}): LostUpload => ({address: 'mxc://x/film', status: 403, place, isBusy: false, ...over})

  it('is named above the text box, and can be sent again', async () => {
    const sendAgain = vi.fn(async () => { throw new Error('The connection broke off.') })
    await show([], {}, null, {uploads: {lost: () => [lost(), lost({address: 'mxc://x/other'})], sendAgain}})
    expect(words()).toBe('“hike.mp4” didn’t get through, so nobody can open it: The server didn’t take it (error 403). Nor did 1 more.')
    await press('Send again')
    expect(sendAgain).toHaveBeenCalledWith(lost())
    expect(page.querySelector('[role=alert]')?.textContent).toBe('The connection broke off.')
    await show([], {}, null, {uploads: {lost: () => [lost({status: 404, place: {...place, threadId: '$t'}})]}})
    expect(words()).toBe('“hike.mp4” in a thread didn’t get through, so nobody can open it: It took too long.')
    await show([], {}, null, {uploads: {lost: () => [lost({isBusy: true})]}})
    expect([...page.querySelectorAll('button')].map(({textContent, disabled}) => [textContent, disabled]), 'no second one meanwhile').toEqual([['One moment…', true], ['Delete', true]])
  })

  it('is deleted only after asking', async () => {
    const giveUp = vi.fn(async () => {})
    const ask = vi.fn(() => false)
    vi.stubGlobal('confirm', ask)
    await show([], {}, null, {uploads: {lost: () => [lost()], giveUp}})
    await press('Delete')
    expect(giveUp).not.toHaveBeenCalled()
    ask.mockReturnValue(true)
    await press('Delete')
    expect(giveUp).toHaveBeenCalledWith(lost())
  })

  it('is also named above the list of rooms, where its room may be far down', async () => {
    const runtime = resolveFacetRuntimeSync(unsentFeature)
    const [{Component}] = runtime.read(noticesFacet)
    const giveUp = vi.fn(async () => {})
    const at = async (upload: LostUpload, over: object = {}) => {
      const chat = standIn({room: () => ({name: 'Hikes'}), ready: () => true, ...over, uploads: {lost: () => [upload], giveUp}})
      await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Component key={upload.address} /></AppProvider>))
    }
    await at(lost())
    expect(page.querySelector('span')?.textContent).toBe('“hike.mp4” in “Hikes” didn’t get through, so nobody can open it.')
    expect(page.querySelector('a')?.getAttribute('href')).toContain(encodeURIComponent('$film'))
    await at(lost({address: 'mxc://x/other', place: null}))
    expect(page.querySelector('span')?.textContent).toBe('A file you sent didn’t get through, so nobody can open it.')
    await press('OK')
    expect(giveUp).toHaveBeenCalledOnce()
    await at(lost({address: 'mxc://x/third'}), {room: () => null, ready: () => false})
    expect(page.querySelector('a'), 'the rooms aren’t known yet').not.toBeNull()
    await at(lost({address: 'mxc://x/fourth'}), {room: () => null})
    expect(page.querySelector('span')?.textContent, 'in a room that they have left').toBe('“hike.mp4” didn’t get through, so nobody can open it.')
    await press('OK')
    expect(giveUp).toHaveBeenCalledTimes(2)
  })
})

it('tries again or gives up the one it names, and says when that doesn’t work', async () => {
  const failed = message('hike.mp4', 'failed')
  const {outbox} = await show([failed, message('b', 'failed')], {drop: vi.fn(async () => { throw new Error('Too late, it has just been sent.') })})
  await press('Try again')
  expect(outbox.retry).toHaveBeenCalledWith(failed)
  const ask = vi.fn(() => false)
  vi.stubGlobal('confirm', ask)
  await press('Don’t send')
  expect(ask).toHaveBeenCalledOnce()
  expect(outbox.drop, 'after a No').not.toHaveBeenCalled()
  ask.mockReturnValue(true)
  await press('Don’t send')
  expect(outbox.drop).toHaveBeenCalledWith(failed)
  expect(page.querySelector('[role=alert]')?.textContent).toBe('Too late, it has just been sent.')
  await show([message('b', 'failed')])
  expect(page.querySelector('[role=alert]'), 'that was about the one before').toBeNull()
})

describe('a change that the server refused', () => {
  const change = message('at 8', 'failed', {eventId: '$x', senderId: '@me:x', notSentBecause: 'The server refused it'})
  const refusedText = () => ({body: 'at 8', mentions: []})

  it('says that it’s a change, and leaves the text box to whoever is typing', async () => {
    const chat = await show([change], {refusedText})
    expect(words()).toBe('Your change “at 8” wasn’t sent: The server refused it.')
    composersOf(chat).setText('!r', 'see you th')
    expect(composersOf(chat).read('!r')).toMatchObject({text: 'see you th', mode: null})
  })

  it('says what was typed under a hidden photo', async () => {
    await show([{...change, kind: 'm.image', attachment: {filename: 'they-marry.jpg', spoiler: ''}} as Message], {refusedText})
    expect(words()).toBe('Your change “at 8” wasn’t sent: The server refused it.')
  })

  it('can only be edited if sending it again would undo something', async () => {
    await show([change], {refusedText, canRetry: () => false})
    expect([...page.querySelectorAll('button')].map(({textContent}) => textContent)).toEqual(['Edit', 'Don’t send'])
  })

  it('goes into the box when asked to, and what was there comes back', async () => {
    const chat = await show([change], {refusedText})
    const composers = composersOf(chat)
    composers.setText('!r', 'see you th')
    await press('Edit')
    expect(composers.read('!r')).toMatchObject({text: 'at 8', mode: {id: 'edit', message: change}})
    expect(chat.outbox.drop).toHaveBeenCalledWith(change)
    composers.start('!r', {id: 'edit', message: message('b', 'sent', {eventId: '$b'}), label: '', text: 'b'})
    composers.finish('!r')
    expect(composers.read('!r').text, 'nor does beginning something else lose it').toBe('at 8')
    composers.finish('!r')
    expect(composers.read('!r')).toMatchObject({text: 'see you th', mode: null})
  })

  it('goes to where the message is', async () => {
    const {threads} = await show([{...change, threadId: '$t'}], {refusedText})
    await press('Edit')
    expect(threads.of).toHaveBeenCalledWith('!r', '$x')
    vi.mocked(threads.of).mockClear()
    await show([change], {refusedText})
    await press('Edit')
    expect(threads.of).not.toHaveBeenCalled()
  })

  it('goes into the box also when that’s for another message, or for a newer change to the same one, which comes back', async () => {
    const chat = await show([change], {refusedText: () => ({body: 'at 8', mentions: [{userId: '@bea:x', text: 'Bea'}]})})
    const composers = composersOf(chat)
    const reply = {id: 'reply', message: message('b', 'sent', {eventId: '$b'}), label: ''}
    const newer = {id: 'edit', message: change, label: '', text: 'at 7'}
    for (const mode of [reply, newer]) {
      composers.start('!r', mode)
      composers.setText('!r', 'half a sent')
      await press('Edit')
      expect(composers.read('!r')).toMatchObject({text: 'at 8', mode: {id: 'edit', message: change}, mentions: [{userId: '@bea:x', text: 'Bea'}]})
      composers.finish('!r')
      expect(composers.read('!r')).toMatchObject({text: 'half a sent', mode: {id: mode.id}})
      composers.clear('!r')
      composers.finish('!r')
    }
  })

  it('goes into the box of its thread, as the text of a file if it is that', async () => {
    const inThread = {...change, threadId: '$t', attachment: {}} as Message
    const chat = await show([inThread], {refusedText}, '$t')
    await press('Edit')
    expect(composersOf(chat).read('!r').mode).toBeNull()
    expect(composersOf(chat).in('$t').read('!r')).toMatchObject({text: 'at 8', mode: {id: 'edit-caption'}})
  })
})

it('keeps the words of what a closed room refused as a draft, before it lets go of them', async () => {
  const [failed, place] = [message('look @Bea', 'failed', {content: {html: 'look <a href="https://matrix.to/#/@bea:x">@Bea</a>'}}), message('the pier', 'failed', {kind: 'm.location'})]
  await show([failed])
  expect(page.textContent).not.toContain('Keep as a draft')
  for (const other of [place, photo('failed', {kind: 'm.sticker'})]) {
    await show([other], {}, null, {isClosed: true})
    expect(page.textContent).not.toContain('Keep as a draft')
  }
  const drop = vi.fn(async () => { throw new Error('Too late') })
  const chat = await show([failed], {drop}, null, {isClosed: true})
  await press('Keep as a draft')
  expect(drop).toHaveBeenCalledWith(failed)
  expect(composersOf(chat).read('!r')).toMatchObject({text: 'look @Bea', mentions: [{userId: '@bea:x', text: '@Bea'}]})
})

const photo = (status: Message['status'], over: Partial<Message> = {}) =>
  message('lake.jpg', status, {kind: 'm.image', transactionId: 't', caption: 'at last', attachment: {filename: 'lake.jpg', mime: 'image/jpeg'} as Message['attachment'], ...over})
const stagedIn = (chat: ChatApi) => {
  const {items, caption} = stagingOf(chat).of('!r')
  return {files: items.map(({file: {name, type, size}}) => ({name, type, size})), caption}
}
const LAKE = {files: [{name: 'lake.jpg', type: 'image/jpeg', size: 3}], caption: 'at last'}

it('keeps a file that a closed room refused with those that wait, and lets go of it only once it’s on the device', async () => {
  const failed = photo('failed')
  let onDevice = () => {}
  const keep = vi.fn(() => new Promise<boolean>(resolve => { onDevice = () => resolve(true) }))
  const chat = await show([failed], {}, null, {isClosed: true, files: {keep}})
  await press('Keep as a draft')
  await act(async () => void await vi.waitFor(() => expect(keep).toHaveBeenCalled()))
  expect(stagedIn(chat)).toEqual(LAKE)
  expect(chat.outbox.drop, 'until then').not.toHaveBeenCalled()
  await press('Keep as a draft')
  expect(stagedIn(chat), 'after a second tap').toEqual(LAKE)
  await act(async () => root.render(null))
  await show([failed], {}, null, {isClosed: true})
  expect(page.querySelector('button:disabled')?.textContent, 'also for who left the room and comes back').toBe('Keep as a draft')
  await act(async () => onDevice())
  expect(chat.outbox.drop).toHaveBeenCalledExactlyOnceWith(failed)
  expect(page.querySelector('button:disabled'), 'if it’s still there').toBeNull()
})

const HIDDEN = {attachment: {filename: 'lake.jpg', mime: 'image/jpeg', spoiler: ''} as Message['attachment'], caption: null}

it('keeps what’s hidden in a photo hidden', async () => {
  const chat = await show([photo('failed', {transactionId: 'hidden', ...HIDDEN})], {}, null, {isClosed: true})
  await press('Keep as a draft')
  await act(async () => void await vi.waitFor(() => expect(chat.outbox.drop).toHaveBeenCalled()))
  expect(stagingOf(chat).of('!r').items.map(({file}) => isHidden(file))).toEqual([true])
  await act(async () => root.render(null))
  const other = await show([photo('failed', {transactionId: 'open'})], {}, null, {isClosed: true})
  await press('Keep as a draft')
  await act(async () => void await vi.waitFor(() => expect(other.outbox.drop).toHaveBeenCalled()))
  expect(stagingOf(other).of('!r').items.map(({file}) => isHidden(file)), 'but only such a one').toEqual([false])
})

it('says so when a refused file can’t be read any more, and doesn’t let go of it', async () => {
  const chat = await show([photo('failed')], {}, null, {isClosed: true, media: async () => { throw new Error('It’s gone') }})
  await press('Keep as a draft')
  expect(page.querySelector('[role=alert]')?.textContent).toBe('It’s gone')
  expect(chat.outbox.drop).not.toHaveBeenCalled()
  expect(page.querySelector('button:disabled')).toBeNull()
})

describe('what was sent after a room was closed', () => {
  const late = (messages: readonly Message[]) => {
    const replaced = {tooLate: () => messages, settle: vi.fn()}
    return {replaced, open: () => show([], {}, null, {isClosed: true, replaced})}
  }

  it('is told of, one after the other, and can be left there', async () => {
    const [first, second, last] = [message('see you at eight', 'sent'), message('bring cake', 'sent'), photo('sent')]
    const {replaced, open} = late([first, second, last])
    await open()
    expect(words()).toBe('“see you at eight” was sent after this chat was closed, so maybe nobody reads it. So were 2 more.')
    await press('Leave it')
    expect(replaced.settle).toHaveBeenCalledExactlyOnceWith(first)
    await press('Leave all')
    expect(replaced.settle).toHaveBeenLastCalledWith(last)
  })

  it('isn’t named if it’s a hidden photo', async () => {
    await late([photo('sent', HIDDEN)]).open()
    expect(words()).toMatch(/^“Hidden photo” was sent/)
  })

  it('can go along as a draft, a file too, and isn’t told of again', async () => {
    const words = message('see you at eight', 'sent')
    const one = late([words])
    const chat = await one.open()
    await press('Keep as a draft')
    expect(composersOf(chat).read('!r').text).toBe('see you at eight')
    expect(one.replaced.settle).toHaveBeenCalledExactlyOnceWith(words)
    const other = late([photo('sent')])
    const second = await other.open()
    await press('Keep as a draft')
    expect(stagedIn(second)).toEqual(LAKE)
    expect(other.replaced.settle).toHaveBeenCalledOnce()
  })

  it.each(['fits', 'doesn’t fit'])('isn’t settled before a file is on the device, however often somebody taps (it %s)', async then => {
    const one = late([photo('sent', {id: then, transactionId: null})])
    let onDevice = () => {}
    const chat = await show([], {}, null, {isClosed: true, replaced: one.replaced, files: {keep: () => new Promise<boolean>(resolve => { onDevice = () => resolve(then === 'fits') })}})
    await press('Keep as a draft')
    await press('Keep as a draft')
    expect(stagedIn(chat)).toEqual(LAKE)
    expect(one.replaced.settle).not.toHaveBeenCalled()
    await act(async () => onDevice())
    expect(one.replaced.settle).toHaveBeenCalledTimes(then === 'fits' ? 1 : 0)
    stagingOf(chat).clear('!r') // sent or taken out
    await act(async () => void await vi.waitFor(() => expect(one.replaced.settle).toHaveBeenCalledOnce()))
  })

  it('can still go along while something else that has the same row in another room is being kept', async () => {
    const files = {keep: () => new Promise<boolean>(() => {})}
    const inRoom = async (eventId: string) => show([], {}, null, {isClosed: true, files, replaced: late([photo('sent', {id: '7', eventId, transactionId: null})]).replaced})
    await inRoom('$here')
    await press('Keep as a draft')
    expect(page.querySelector('button:disabled')).not.toBeNull()
    await act(async () => root.render(null))
    await inRoom('$there')
    expect(page.querySelector('button:disabled')).toBeNull()
  })

  it('has nothing to say where nothing was', async () => {
    await late([]).open()
    expect(page.textContent).toBe('')
  })
})
