import {useEffect, useLayoutEffect, useRef, useState} from 'react'
import {hasRoomBeside} from '../beside'
import {hasComeBack, leadsOn, readRoute, routeNow, takeLeftBeside, type Route} from '../route'
import {isOnlyTouched} from './keyboards'

/** Keys just led somewhere, or “Reply” in a notification, so what opens there takes the focus. After any other tap it doesn't: a phone would show its keyboard. */
let isMeant: ((now: Route) => boolean) | null = null
export const expectFocus = (at: (now: Route) => boolean = () => true) => { isMeant = at }
/** True once, and only where it was meant. There may have been nothing to write in. */
export const takeFocus = () => {
  const taken = isMeant?.(routeNow()) ?? false
  isMeant = null
  return taken
}

const FIRST_CHOICE = ':is(input:not([hidden], [type=file]), textarea, button, a[href]):not(.back, :disabled)'
const isInSightOf = (section: HTMLElement) => (choice: HTMLElement) => {
  const [{top, bottom}, around] = [choice.getBoundingClientRect(), section.getBoundingClientRect()]
  return top >= (section.querySelector(':scope > .bar')?.getBoundingClientRect().bottom ?? around.top) && bottom <= around.bottom
}
/** A list that someone comes back to is where they left it, and its first button can be far above. */
const firstChoice = (section: HTMLElement) => {
  const choices = [...section.querySelectorAll<HTMLElement>(FIRST_CHOICE)]
  return choices.find(isInSightOf(section)) ?? choices[0] ?? section.querySelector<HTMLElement>('.back')
}
/** For a panel or screen: the focus goes to the first thing in sight to write in or choose, if keys opened it. For a thread: to its
 *  text box, if keys closed what covered it. A page that came back with its conversation doesn't get it, and gives back what it takes itself
 *  as it's drawn, such as a search. */
export const useKeyboardFocus = (isCovered = false) => {
  const section = useRef<HTMLElement>(null)
  const wasCovered = useRef(isCovered)
  const [before] = useState(() => document.activeElement)
  useLayoutEffect(() => {
    const now = document.activeElement
    if (!hasComeBack() || !(now instanceof HTMLElement) || !section.current!.contains(now)) return
    now.blur()
    if (before instanceof HTMLElement) before.focus({preventScroll: true})
  }, [before])
  useEffect(() => {
    if (wasCovered.current && !isCovered && takeFocus()) (section.current!.matches(CONVERSATION) ? textBoxIn(section.current) : firstChoice(section.current!))?.focus()
    wasCovered.current = isCovered
  }, [isCovered])
  useEffect(() => {
    const element = section.current!
    if (element.matches(CONVERSATION) || hasComeBack() || !takeFocus() || element.contains(document.activeElement)) return
    firstChoice(element)?.focus()
  }, [])
  return section
}

const CONVERSATION = '.conversation, .thread'
export const ROW = '.message[data-id]'
// Not one that's behind a photo and the like.
const PANEL = '.room > .panel:not(.thread, [inert])'
const BESIDE = '.room > .panel.beside:not([inert])'

/** Whether the page that's open leaves the conversation in sight. */
export const isPageBeside = () => document.querySelector(BESIDE) !== null
/** Whether the conversation of the address can be seen: it isn't behind a page, and not the one from before, while the next is still to come. */
export const isChatInSight = () => {
  const {roomId, threadId, panel} = routeNow()
  const {room, thread} = document.querySelector<HTMLElement>('.room')?.dataset ?? {}
  return room === roomId && (thread ?? null) === threadId && (panel === null || document.querySelector<HTMLElement>(BESIDE)?.dataset.panel === panel)
}
/** The page that the open one belongs to. */
export const pageUnder = () => document.querySelector<HTMLElement>('.room > [data-under]:not([inert])')?.dataset.under

let lastUsed: HTMLElement | null = null
/** A click on a message leaves the focus nowhere, and still says which conversation someone is at. */
export const noteUse = ({target, type}: Event) => {
  if (!(target instanceof Element)) return
  lastUsed = target.closest<HTMLElement>(CONVERSATION) ?? lastUsed
  // Not by the focus alone: a page can take that itself.
  if (target.closest(type === 'pointerdown' ? '.room > .panel' : '.thread')) takeLeftBeside()
}

/** Once another conversation is in the place of that one: what's typed without a cursor mustn't go there, also when it's back. */
export const forgetUse = () => { lastUsed = null }

/** The conversation with the focus, or else the one that was used last. A thread can be open beside its room. Before either was used, it's
 *  the thread, unless that only came back with the room. */
export const conversationAt = (target: Element | null): HTMLElement | null => {
  const all = [...document.querySelectorAll<HTMLElement>(CONVERSATION)].filter(({inert}) => !inert)
  return [target?.closest<HTMLElement>(CONVERSATION), lastUsed].find(one => one && all.includes(one)) ?? all.at(hasComeBack() ? 0 : -1) ?? null
}

/** What to send to a `.timeline`, so that it shows its end. */
export const GO_TO_NEWEST = 'go-to-newest'
/** Tells a `.timeline` that keys take the view to a message that wasn't in sight. Nobody has seen what's in between. */
export const WENT_FAR = 'went-far'

export const textBoxIn = (conversation: Element | null) => conversation?.querySelector<HTMLTextAreaElement>('.composer > textarea') ?? null
export const rowsIn = (conversation: Element | null) => [...conversation?.querySelectorAll<HTMLElement>(ROW) ?? []]
/** The message that keys went to, not something in it. */
export const focusedRow = (target: Element | null) => (target?.matches(`${ROW}[tabindex]`) ? target as HTMLElement : null)

/** Call it once a dialog that keys opened has closed. Chromium gives the focus back to the text box, but loses the cursor when the dialog
 *  leaves the page, and what's typed then goes nowhere. Taking the focus again keeps it. If what had the focus is gone, such as with
 *  another conversation, the closed dialog still has it, and then nothing. Not behind a panel, where nobody
 *  would see what they write. */
export const wakeTextBox = () => {
  const had = document.activeElement
  const isLost = had === document.body || had?.closest('dialog:not([open])')
  const box = !isLost ? had : routeNow().panel === null && isChatInSight() ? textBoxIn(conversationAt(null)) : null
  if (!(box instanceof HTMLTextAreaElement)) return
  box.blur()
  box.focus()
}

let labels = 0
/** Only for as long as keys go through the messages: with a click, a message must not take the focus, or the next letter would act on it. */
export const focusRow = (row: HTMLElement) => {
  letGoOfRows()
  const bubble = row.querySelector('.bubble')
  if (bubble) { // or a screen reader would only say that it's in a list
    bubble.id ||= `message-${++labels}`
    row.id ||= `${bubble.id}-from`
    row.setAttribute('aria-label', row.dataset.sender ?? '') // which isn't on the screen for each one
    row.setAttribute('aria-labelledby', `${row.id} ${bubble.id}`)
  }
  row.tabIndex = -1
  row.focus({preventScroll: true})
  const timeline = row.closest<HTMLElement>('.timeline')
  if (timeline && !isInSightOf(timeline)(row)) timeline.dispatchEvent(new Event(WENT_FAR))
  row.scrollIntoView({block: 'nearest'})
}
export const letGoOfRows = () => document.querySelectorAll(`${ROW}[tabindex]`).forEach(row => {
  if (row === document.activeElement) (row as HTMLElement).blur()
  row.removeAttribute('tabindex')
  row.removeAttribute('aria-labelledby')
  row.removeAttribute('aria-label')
})

export const lastRowInSight = (timeline: Element) => {
  const rows = rowsIn(timeline)
  const {bottom} = timeline.getBoundingClientRect()
  return rows.findLast(row => row.getBoundingClientRect().top < bottom) ?? rows.at(-1)
}
/** The one that had the focus last, or the last one in sight. */
const rowToStartAt = (timeline: Element) => rowsIn(timeline).find(row => row.hasAttribute('tabindex')) ?? lastRowInSight(timeline)

export const roomLinks = () => [...document.querySelectorAll<HTMLElement>('nav .rooms a[href]')]

const isUsable = (element: Element) => !element.closest('[inert]') && element.getClientRects().length > 0

/** The parts of the window, in the order they're in, and how each takes the focus. */
const sections = (): {part: Element; enter(): void}[] => {
  const list = document.querySelector('nav > .screen') ?? document.querySelector('nav')
  const panel = document.querySelector('.shell > main .screen') ?? document.querySelector(PANEL)
  const conversations = panel && !panel.matches(BESIDE) ? [] : [...document.querySelectorAll(CONVERSATION)]
  return [
    ...(list ? [{part: list, enter: () => {
      const links = roomLinks().filter(isUsable)
      ;(links.find(link => link.ariaCurrent === 'page') ?? links[0] ?? list.querySelector<HTMLElement>(FIRST_CHOICE))?.focus()
    }}] : []),
    ...conversations.flatMap(conversation => {
      const [timeline, box] = [conversation.querySelector('.timeline'), textBoxIn(conversation)]
      const row = timeline && rowToStartAt(timeline)
      return [...(timeline && row ? [{part: timeline, enter: () => focusRow(row)}] : []), ...(box ? [{part: box.parentElement!, enter: () => box.focus()}] : [])]
    }),
    ...(panel ? [{part: panel, enter: () => panel.querySelector<HTMLElement>(FIRST_CHOICE)?.focus()}] : []),
  ].filter(({part}) => isUsable(part))
}
/** To the next or the previous part of the window, around the end. */
export const focusSection = (by: 1 | -1) => {
  const all = sections()
  const at = all.findIndex(({part}) => part.contains(document.activeElement))
  all.at(at < 0 ? (by > 0 ? 0 : -1) : (at + by) % all.length)?.enter()
}

/** Call it once `to` is the address: gives the focus to the text box there, or to what opens over it. */
export const focusAt = (to: Route, from: Route) => {
  expectFocus(now => leadsOn(to) || (now.roomId === to.roomId && (now.threadId === to.threadId || (to.threadId === null && hasComeBack()))))
  if (to.panel !== null || to.roomId === null || to.roomId !== from.roomId) return
  // One that was there already isn't drawn anew.
  const isDrawn = to.threadId === null || (to.threadId === from.threadId && to.threadId === document.querySelector<HTMLElement>('.room')?.dataset.thread)
  const box = isDrawn ? textBoxIn(document.querySelector(to.threadId === null ? '.conversation:not([inert])' : '.thread')) : null
  if (!box || box.closest('[inert]')) return // `useKeyboardFocus` has it once that's lifted
  takeFocus()
  box.focus()
}

/** As `focusAt`, once a page or a photo is closed that leaves the conversation in sight: the cursor goes back to where somebody was before, in the
 *  conversation or in the thread beside it. Or words for the one would go to the other. */
export const focusBack = (to: Route, from: Route) => {
  const isThreadInSight = to.threadId !== null && (to.panel === null || to.isThreadInstead)
  const wasInRoom = !to.isThreadInstead && lastUsed?.isConnected && lastUsed.matches('.conversation')
  focusAt({...to, panel: null, threadId: isThreadInSight && !wasInRoom ? to.threadId : null}, from)
}

/** Whether a thread has the cursor as soon as it opens beside its room. Not if it came back with the room, nor where that would bring up a phone's
 *  keyboard, nor if a page beside it led there, such as a search: somebody may go on in that. */
export const isThreadForWriting = () => hasRoomBeside() && !isOnlyTouched() && !hasComeBack() && !routeNow().isThreadInstead
/** Call it once a notification has led to a thread. It can have been open beside the room already, with the cursor in the room's text box, and what's
 *  written next would go to everybody. */
export const leaveRoomBox = () => {
  forgetUse()
  const [box, at] = [textBoxIn(document.querySelector('.thread')), document.activeElement]
  if (box && isThreadForWriting()) box.focus({preventScroll: true})
  else if (at instanceof HTMLElement && at.closest('.conversation')) at.blur()
}

/** Goes to an address (`src/app/route.ts`), with the focus where someone would write or choose there. Not from inside an open sheet, which keeps the focus. */
export const goTo = (href: string) => {
  const [from, to] = [readRoute(location.hash), readRoute(href)]
  // What's typed before the next conversation is there must not get into this one.
  if (to.roomId !== from.roomId) textBoxIn(conversationAt(document.activeElement))?.blur()
  location.hash = href
  focusAt(to.panel === null ? to : routeNow(), from) // a page can have opened over the thread
}
