import {act} from 'react'
import {createRoot} from 'react-dom/client'
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {standIn} from '@/chat/chat.testing'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {fuzz} from '@/fuzz.testing'
import {AppProvider} from '../context'
import {panelHref, roomHref} from '../route'
import {Shortcuts} from '.'

// Whatever somebody does with mouse and keys, and however late the page is drawn after its address: a letter goes into the text
// box if the chat on the screen is what they mean, and nowhere otherwise.

type Room = '!a:x' | '!b:x'
/** `beside` leaves the chat in sight, `over` doesn't. */
type Page = 'beside' | 'over' | null
interface Place {
  room: Room
  page: Page
}

const chat = standIn({
  subscribe: () => () => {}, version: () => 0, drafts: createDevice().reopen(), rooms: () => [], room: () => ({invited: false}),
  threads: {here: null, in: () => chat}, around: {here: null, in: () => chat}, messages: () => [],
})
const runtime = resolveFacetRuntimeSync([])

const Screen = ({room, page, nth}: Place & {nth: number}) => (
  <>
    <nav><ul className="rooms">{['!a:x', '!b:x'].map(id => <li key={id}><a href={roomHref(id)} data-to={id}>{id}</a></li>)}</ul></nav>
    <div className="room" data-room={room}>
      <section className="conversation" key={room}>
        <div className="timeline"><p className="bubble">one</p></div>
        <footer className="composer"><textarea /></footer>
      </section>
      {page && <section key={nth} className={`panel ${page}`} data-panel={page}><h2>About</h2><button>Next</button></section>}
    </div>
    <Shortcuts />
  </>
)

const room = fc.constantFrom<Room>('!a:x', '!b:x')
const step = fc.oneof(
  fc.record({act: fc.constantFrom('pick' as const, 'goThroughList' as const), room}),
  fc.record({act: fc.constant('open' as const), page: fc.constantFrom('beside' as const, 'over' as const)}),
  fc.record({act: fc.constantFrom('clickMessage' as const, 'clickPage' as const, 'nextPage' as const, 'closePage' as const, 'enter' as const, 'escape' as const, 'otherWindow' as const, 'shortcut' as const)}),
  {weight: 3, arbitrary: fc.record({act: fc.constant('draw' as const)})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('type' as const)})},
)

fuzz('writes into the chat on the screen or nowhere, in whatever order things happen', 300, fc.asyncProperty(fc.array(step, {maxLength: 14}), async steps => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({matches: false, addEventListener: () => {}, removeEventListener: () => {}}))
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Linux x86_64')
  let place: Place = {room: '!a:x', page: null}
  let drawn = place
  let nth = 0
  /** Whether keys led to what has the focus, and somebody hasn't chosen it yet. */
  let isPassing = false
  let isAtPage = false
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  const draw = () => act(async () => {
    drawn = place
    root.render(<AppProvider chat={chat} runtime={runtime}><Screen {...place} nth={nth} /></AppProvider>)
  })
  const go = (next: Place) => {
    place = next
    location.hash = next.page ? panelHref(next.room, next.page) : roomHref(next.room)
  }
  const find = (what: string) => document.querySelector<HTMLElement>(what)!
  const real = <E extends Event>(event: E) => Object.defineProperty(event, 'isTrusted', {value: true})
  const click = (what: string) => act(async () => {
    find(what).dispatchEvent(real(new Event('pointerdown', {bubbles: true})))
    const taker = find(what).closest<HTMLElement>('a, button')
    if (taker) taker.focus()
    else (document.activeElement as HTMLElement).blur()
    ;[isPassing, isAtPage] = [false, find(what).closest('.panel') !== null]
  })
  const press = (key: string, more: KeyboardEventInit = {}) => act(async () => {
    const event = real(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...more}))
    event.getModifierState = () => false
    document.activeElement!.dispatchEvent(event)
  })
  const isInBox = () => document.activeElement!.matches('textarea')
  try {
    go(place)
    await draw()
    await click('.bubble')
    for (const now of steps) {
      const link = document.activeElement!.closest<HTMLElement>('.rooms a')
      if (now.act === 'draw') await draw()
      else if (now.act === 'pick') {
        await click(`[data-to="${now.room}"]`)
        go({room: now.room, page: null})
      } else if (now.act === 'goThroughList') {
        await press('Tab')
        const next = find(`[data-to="${now.room}"]`)
        if (next === document.activeElement) continue
        await act(async () => next.focus())
        isPassing = true
      } else if (now.act === 'enter') {
        if (!link) continue
        await press('Enter')
        isPassing = false
        go({room: link.dataset.to as Room, page: null})
      } else if (now.act === 'open') {
        await click('.bubble')
        go({...place, page: now.page})
      } else if (now.act === 'clickMessage') await click('.bubble')
      else if (now.act === 'clickPage' || now.act === 'nextPage' || now.act === 'closePage') {
        if (!drawn.page) continue
        await click(now.act === 'clickPage' ? '.panel h2' : '.panel button')
        if (now.act === 'nextPage') nth++
        if (now.act === 'closePage') go({...place, page: null})
      } else if (now.act === 'escape') await press('Escape')
      else if (now.act === 'shortcut') await press('c', {ctrlKey: true})
      else if (now.act === 'otherWindow') {
        await press('Meta')
        if (document.activeElement !== document.body) await act(async () => void document.activeElement!.dispatchEvent(new Event('focusin', {bubbles: true})))
      } else {
        const [before, wasInBox] = [document.activeElement, isInBox()]
        // A chat that's gone from the address, or behind a page, isn't what anybody means.
        const isInSight = drawn.room === place.room && (place.page === null || (place.page === 'beside' && drawn.page === 'beside'))
        await press('h')
        if (wasInBox) continue
        if (isInSight && !isPassing && !(isAtPage && drawn.page)) expect(isInBox(), 'it goes into the box').toBe(true)
        else expect(document.activeElement, 'nothing moves').toBe(before)
      }
    }
  } finally {
    await act(async () => root.unmount())
    document.body.replaceChildren()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
}))
