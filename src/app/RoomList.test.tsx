import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {RoomSummary} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {roomMarksFeature} from '@/features/roomMarks'
import {roomWordsFeature} from '@/features/roomWords'
import {spacesFeature} from '@/features/spaces'
import {AppProvider, composersOf} from './context'
import type {RoomWordsSource} from './extensionPoints'
import {createGuard} from './extensions/guard'
import {createLayers} from './extensions/layers'
import {bring, type Extension} from './extensions/offer'
import type {Extensions} from './extensions/running'
import {RoomList} from './RoomList'
import {RoomPicker} from './RoomPicker'
import {provideLeftBeside, roomHref, threadHref} from './route'
import {takeFocus} from './shortcuts/focus'
import {typeInto} from './typing.testing'

const room = (name: string, lastActivity: number) => ({id: `!${name}:x`, name, lastActivity, unread: 0, mentions: 0, preview: '', previewRead: null}) as RoomSummary

it.each([
  ['the list', <RoomList selected={null} />],
  ['choosing where something goes', <RoomPicker onPick={() => {}} />],
])('leaves the rows where they are during a tap, and moves them after it, in %s', async (_, list) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  let rooms = [room('Attic', 3), room('Books', 2), room('Cellar', 1)]
  let version = 0
  let changed = () => {}
  const chat = standIn({
    subscribe: (listener: () => void) => { changed = listener; return () => {} },
    version: () => version, rooms: () => rooms, outbox: {failed: () => []},
  })
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}>{list}</AppProvider>))
  const names = () => [...page.querySelectorAll('.room-name')].map(name => name.textContent)
  const books = page.querySelectorAll('.room-name')[1]

  await act(async () => void books.dispatchEvent(new Event('pointerdown', {bubbles: true})))
  await act(async () => {
    rooms = [room('Attic', 3), room('Books', 2), room('Cellar', 4)]
    version++
    changed()
  })
  expect(names()).toEqual(['Attic', 'Books', 'Cellar'])
  await act(async () => void books.dispatchEvent(new Event('pointercancel', {bubbles: true})))
  expect(names()).toEqual(['Cellar', 'Attic', 'Books'])
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

describe('under a room’s name', () => {
  const attic = {...room('Attic', 3), preview: 'You: see you', unsent: 'waits' as const}
  const books = {...room('Books', 2), preview: 'Bea: hi', unsent: null}
  const cellar = {...room('Cellar', 1), preview: 'Bea: hi', unsent: null}
  const den = {...room('Den', 0), preview: 'You: bye', unsent: 'failed' as const}
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  const tell = vi.fn()
  const show = async (rooms: readonly RoomSummary[], bringing: Extension, selected: string | null = null) => {
    const runtime = resolveFacetRuntimeSync(roomWordsFeature)
    const drafts = createDevice().reopen()
    const chat = standIn({
      rooms: () => rooms, outbox: {failed: (id: string) => (id === books.id ? [{body: 'hike.mp4'}, {body: 'and more'}] : id === '!Hidden:x' ? [{body: 'they-marry.jpg', kind: 'm.image', attachment: {filename: 'they-marry.jpg', spoiler: ''}}] : id === '!Empty:x' ? [{body: ''}] : [])}, drafts,
    })
    const layers = createLayers(runtime)
    const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
    layers.set('theirs', {kind: 'person', rooms: [attic.id, books.id]}, bring(bringing, 'person', guard, tell, [attic.id, books.id]))
    const extensions = {layers, subscribe: () => () => {}, version: () => 0} as unknown as Extensions
    const page = document.body.appendChild(document.createElement('div'))
    const root = createRoot(page)
    await act(async () => root.render(<AppProvider chat={chat} runtime={runtime} extensions={extensions}><RoomList selected={selected} /></AppProvider>))
    const signs = () => [...page.querySelectorAll('.rooms > li')].map(row => [...row.querySelectorAll('.room-sign, .badge')].map(sign => (sign.classList.contains('badge') ? sign.textContent : sign.getAttribute('aria-label'))))
    return {page, signs, composers: composersOf(chat), previews: () => [...page.querySelectorAll('.preview')].map(({textContent}) => textContent), end: () => act(async () => root.unmount())}
  }

  it('has signs beside how much is unread, each with a name, and one’s own extensions can add some', async () => {
    const {signs, end} = await show([{...attic, unread: 3}, {...books, invited: true}, cellar], ({roomSignsFacet: facet}) => [
      facet.of({id: 'heart', sign: ({room: {id}}) => ({text: '♥', label: `New in ${id}`})}), facet.of({id: 'none', sign: () => null}), facet.of({id: 'open', sign: ({isOpen}) => (isOpen ? {text: 'x', label: 'x'} : null)}),
    ])
    expect(signs()).toEqual([[`New in ${books.id}`, 'New'], [`New in ${attic.id}`, '3'], []])
    await end()
  })

  it('marks what one wrote oneself as sent or read, and that it’s on its way, in words too', async () => {
    const [sent, read, sending] = [{...room('Sent', 3), preview: 'hello', previewRead: false}, {...room('Read', 2), preview: 'hi', previewRead: true}, {...room('Sending', 1), preview: 'well', unsent: 'waits' as const}]
    const {page, previews, end} = await show([sent, read, sending, {...cellar, lastActivity: 0}], ({roomWordsFacet: words}) => words.of({id: 'quiet', words: () => null}))
    const marks = [...page.querySelectorAll('.preview')].map(preview => preview.querySelector<HTMLElement>('.mark'))
    expect(marks.map(mark => mark?.getAttribute('aria-label') ?? null)).toEqual(['Yours, sent', 'Yours, read', 'Yours, being sent', null])
    expect(previews()).toEqual([' hello', ' hi', ' well', 'Bea: hi'])
    expect(marks[0]!.querySelector('path')!.getAttribute('d'), 'not only by its colour').not.toBe(marks[1]!.querySelector('path')!.getAttribute('d'))
    expect(marks.slice(0, 2).map(mark => mark!.dataset.strong)).toEqual([undefined, 'true'])
    await end()
  })

  it('says that something wasn’t sent, and what waits only once that takes a while', async () => {
    const {previews, end} = await show([attic, books, cellar, den], ({roomWordsFacet: words}) => words.of({id: 'loud', words: () => ({text: 'nothing to see'})}))
    expect(previews()).toEqual([' You: see you', 'Not sent: hike.mp4', 'Bea: hi', 'You: bye'])
    await act(async () => void vi.advanceTimersByTime(6000))
    expect(previews()).toEqual([' Not sent yet: You: see you', 'Not sent: hike.mp4', 'Bea: hi', 'Not sent: You: bye'])
    await end()
  })

  it('doesn’t name a hidden photo that wasn’t sent', async () => {
    const {previews, end} = await show([room('Hidden', 1)], ({roomWordsFacet: words}) => words.of({id: 'quiet', words: () => null}))
    expect(previews()).toEqual(['Not sent: Hidden photo'])
    await end()
  })

  it('says how many replies are new in threads instead of a message that was read, unless something waits to be sent', async () => {
    const {previews, end} = await show([{...cellar, newOnlyInThreads: 2}, {...room('Den', 0), newOnlyInThreads: 3, newInThreadsMayBeFewer: true}, {...books, newOnlyInThreads: 1}, {...attic, unsent: null, newOnlyInThreads: 0}], ({roomWordsFacet: words}) => words.of({id: 'quiet', words: () => null}))
    expect(previews()).toEqual(['You: see you', 'Not sent: hike.mp4', '2 new in threads', 'New in threads'])
    await end()
  })

  it('says that something was sent only once the chat was closed', async () => {
    const closed = {...cellar, replaced: true}
    const {previews, end} = await show([{...closed, preview: 'You: see you', sentTooLate: true}, {...closed, id: '!other:x'}], ({roomWordsFacet: words}) => words.of({id: 'quiet', words: () => null}))
    expect(previews()).toEqual(['You wrote here after it was closed', 'This chat is closed'])
    await end()
  })

  it('says what an extension has to say, where it counts, but first of all what somebody forgot to send or answer', async () => {
    const given = vi.fn()
    const quiet = {...attic, unsent: null}
    const {previews, composers, end} = await show([quiet, books, cellar, {...room('Den', 0), id: attic.id, invited: true}], ({roomWordsFacet: words}) => words.of({id: 'topic', words: at => {
      given(at)
      return {label: 'About', text: at.room.name}
    }}))
    expect(previews()).toEqual(['You’re invited', 'About: Attic', 'Not sent: hike.mp4', 'Bea: hi'])
    await act(async () => composers.setText(attic.id, 'a secret'))
    expect(previews()[1]).toBe('Draft: a secret')
    expect(new Set(given.mock.calls.map(([at]) => Object.keys(at as object).sort().join())), 'it never gets a draft').toEqual(new Set(['isOpen,room']))
    expect(JSON.stringify(given.mock.calls)).not.toContain('secret')
    expect(tell, 'it’s for these rooms only, and works there').not.toHaveBeenCalled()
    await end()
  })

  it('says of the open room only what didn’t get out: a draft is on the screen there', async () => {
    const {previews, composers, end} = await show([books, cellar, {...room('Empty', 0), preview: 'You: x'}], ({roomWordsFacet: words}) => words.of({id: 'quiet', words: () => null}), cellar.id)
    await act(async () => [books.id, cellar.id].forEach(id => composers.setText(id, 'half a')))
    expect(previews()).toEqual(['Not sent: hike.mp4', 'Bea: hi', 'Not sent '])
    await end()
  })

  it('goes on as before where an extension fails or says something that’s no words', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const words of [() => { throw new Error('no') }, () => 'words', () => ({text: 5}), () => ({text: 'x', html: '<b>'})]) {
      const {previews, end} = await show([{...attic, unsent: null}], ({roomWordsFacet: point}) => point.of({id: 'odd', words: words as never}))
      expect(previews()).toEqual(['You: see you'])
      await end()
    }
  })

  it('lets an extension change or take away what achat says there', async () => {
    const {previews, end} = await show([{...attic, unsent: null}], ({roomWordsFacet: point, change}) => change(point, 'newest-message', original => ({...original, words: at => ({text: (original.words(at)?.text ?? '').toUpperCase()})} satisfies RoomWordsSource)))
    expect(previews()).toEqual(['YOU: SEE YOU'])
    await end()
    const without = await show([{...attic, unsent: null}], ({roomWordsFacet: point, change}) => change(point, 'newest-message', () => null))
    expect(without.previews()).toEqual([''])
    await without.end()
  })
})

it('ends a search where the list stays beside what was opened, and only when something opens here', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const chat = standIn({rooms: () => [room('Attic', 3), room('Books', 2)], outbox: {failed: () => []}})
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><RoomList selected={null} /></AppProvider>))
  const [box, set] = [page.querySelector('input')!, Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!]
  const scroller = page.querySelector('.rooms-scroller')!
  const clicked = async (width: number, how: MouseEventInit & {on?: string} = {}) => {
    ;(window as unknown as {happyDOM: {setViewport(size: {width: number}): void}}).happyDOM.setViewport({width})
    await act(async () => {
      set.call(box, 'boo')
      box.dispatchEvent(new Event('input', {bubbles: true}))
    })
    scroller.scrollTop = 500
    expect(page.querySelectorAll('.room-name')).toHaveLength(1)
    await act(async () => void page.querySelector(how.on ?? '.rooms a')!.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, detail: 1, ...how})))
    return [box.value, scroller.scrollTop]
  }
  takeFocus()
  expect(await clicked(1280)).toEqual(['', 0])
  expect(takeFocus(), 'after a click the text box doesn’t take it').toBe(false)
  for (const how of [{metaKey: true}, {altKey: true}, {on: '.rooms-scroller'}]) expect(await clicked(1280, how)).toEqual(['boo', 500])
  expect(await clicked(390)).toEqual(['boo', 500])
  expect(await clicked(1280, {detail: 0})).toEqual(['', 0])
  expect(takeFocus(), 'the link that had it can be gone').toBe(true)
  page.addEventListener('click', event => event.preventDefault(), {once: true, capture: true}) // as after a long press
  expect(await clicked(1280)).toEqual(['boo', 500])
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

describe('all of the list', () => {
  const marks = {favourite: vi.fn(async () => {}), lowPriority: vi.fn(async () => {}), unread: vi.fn(async () => {}), notify: vi.fn(async () => {})}
  const rooms = [
    {...room('Lake', 9), mentions: 1, unread: 2, picture: 'mxc://x/lake'}, room('Books', 8), {...room('Bea', 7), unread: 3, direct: true, personId: '@bea:x'}, {...room('Attic', 12), quietNews: true, notify: 'mentions' as const},
    {...room('Dusk', 1), favourite: true, markedUnread: true}, {...room('News', 10), lowPriority: true, quietNews: true, notify: 'none' as const},
  ]
  let page: HTMLElement
  let root: Root
  const draw = async (now: readonly RoomSummary[] = rooms) => {
    const chat = standIn({
      rooms: () => now, outbox: {failed: () => []}, pictures: {url: async picture => `blob:${picture}`}, marks,
      spaces: {list: () => [{id: '!v:x', name: 'Village', roomIds: new Set(['!Books:x'])}]},
    })
    await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([roomMarksFeature, spacesFeature])}><RoomList selected={null} /></AppProvider>))
  }
  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private readonly tell: (entries: object[]) => void) {}
      observe() { this.tell([{isIntersecting: true}]) }
      disconnect() {}
    })
    root = createRoot(page = document.body.appendChild(document.createElement('div')))
    await draw()
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    page.remove()
    vi.unstubAllGlobals()
  })
  const names = () => [...page.querySelectorAll('.room-name')].map(({textContent}) => textContent)
  const press = (name: string) => act(async () => [...page.querySelectorAll('button')].find(button => (button.getAttribute('aria-label') ?? button.textContent).startsWith(name))!.click())
  const rowOf = (name: string) => [...page.querySelectorAll('.rooms > li')].find(row => row.querySelector('.room-name')?.textContent === name)!
  const signsOf = (name: string) => [...rowOf(name).querySelectorAll('[aria-label]:not(button)')].map(sign => sign.getAttribute('aria-label'))

  it('says of each what’s new there, a mention unlike the rest, and what makes no noise', async () => {
    await press('Low priority')
    expect(['Lake', 'Books', 'Bea', 'Attic', 'Dusk', 'News'].map(signsOf)).toEqual([['1 mentions'], [], ['3 unread'], ['New messages, without notifications'], ['Favourite', 'Marked unread'], ['Notifications off', 'New messages, without notifications']])
  })

  it('has the picture of each or its initials, and people look different from groups', () => {
    const pictures = [...page.querySelectorAll('.picture')].map(picture => [picture.querySelector('img')?.getAttribute('src') ?? picture.textContent, picture.classList.contains('person')])
    expect(pictures).toEqual([['D', false], ['A', false], ['blob:mxc://x/lake', false], ['B', false], ['B', true]])
  })

  it('has favourites on top, and folds away what has low priority', async () => {
    expect(names()).toEqual(['Dusk', 'Attic', 'Lake', 'Books', 'Bea'])
    await press('Low priority')
    expect(names()).toEqual(['Dusk', 'Attic', 'Lake', 'Books', 'Bea', 'News'])
  })

  it('shows only what somebody chose, and all of it again after a second press', async () => {
    await press('Unread')
    expect(names(), 'what makes no noise comes last, though it’s the newest').toEqual(['Dusk', 'Lake', 'Bea', 'Attic'])
    await press('People')
    expect(names()).toEqual(['Bea'])
    await press('Village')
    expect(names()).toEqual(['Books'])
    await press('Village')
    expect(names()).toHaveLength(5)
  })

  it('looks past that for a name, also among what has low priority', async () => {
    await press('People')
    await act(async () => typeInto(page.querySelector('input')!, 'ew'))
    expect(names()).toEqual(['News'])
    await act(async () => typeInto(page.querySelector('input')!, ''))
    expect(names()).toEqual(['Bea'])
  })

  it.each<[string, string, () => unknown, unknown[]]>([
    ['Books', 'Add to favourites', () => marks.favourite, ['!Books:x', true]], ['Dusk', 'Remove from favourites', () => marks.favourite, ['!Dusk:x', false]],
    ['Books', 'Move to low priority', () => marks.lowPriority, ['!Books:x', true]], ['Books', 'Mark as unread', () => marks.unread, ['!Books:x']],
    ['Books', 'Turn notifications off', () => marks.notify, ['!Books:x', 'none']],
  ])('does with %s what its menu says: %s', async (name, action, mark, given) => {
    vi.clearAllMocks()
    await press(`Options for ${name}`)
    await press(action)
    expect(mark()).toHaveBeenCalledExactlyOnceWith(...given)
    expect(page.querySelector('dialog')).toBeNull()
  })

  it('keeps the menu of a room open while rooms move', async () => {
    await press('Options for Books')
    const menu = page.querySelector('dialog')!
    await draw([{...rooms[1], unread: 1, lastActivity: 20}, ...rooms.filter(({name}) => name !== 'Books')])
    expect(names()[1]).toBe('Books')
    expect([menu.isConnected, menu.closest('li'), page.querySelector('dialog') === menu]).toEqual([true, null, true])
  })
})

it('keeps a room that was left behind for a newer one only while something waits there, in a thread too, and finds it in a search', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const old = {...room('Lake', 1), leftBehind: true, replaced: true}
  const chat = standIn({rooms: () => [old, room('Books', 2)], outbox: {failed: () => []}})
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  const inThread = composersOf(chat).in('$t')
  inThread.setText(old.id, 'mine leaks')
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><RoomList selected={null} /></AppProvider>))
  const names = () => [...page.querySelectorAll('.room-name')].map(name => name.textContent)
  expect(names()).toEqual(['Books', 'Lake'])
  expect(page.textContent).toMatch(/Draft in a thread:\s*mine leaks/)
  await act(async () => inThread.setText(old.id, ''))
  expect(names()).toEqual(['Books'])
  await act(async () => typeInto(page.querySelector('input')!, 'lak'))
  expect(names()).toEqual(['Lake'])
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

it('the second half of a double click doesn’t close what came back with the conversation, and later clicks there do', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const attic = room('Attic', 3)
  const end = provideLeftBeside(() => threadHref(attic.id, '$t'))
  history.pushState(null, '', roomHref(attic.id))
  dispatchEvent(new HashChangeEvent('hashchange'))
  const cameAt = performance.now()
  const chat = standIn({rooms: () => [attic], outbox: {failed: () => []}})
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><RoomList selected={attic.id} /></AppProvider>))
  /** Whether that leads to where the link says. */
  const click = async (after: number) => {
    const event = Object.defineProperty(new MouseEvent('click', {bubbles: true, cancelable: true}), 'timeStamp', {value: cameAt + after})
    await act(async () => void document.querySelector(`a[href="${roomHref(attic.id)}"]`)!.dispatchEvent(event))
    return !event.defaultPrevented
  }
  expect([await click(200), await click(1000)]).toEqual([false, true])
  await act(async () => root.unmount())
  end()
  vi.unstubAllGlobals()
})
