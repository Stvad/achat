import type {ChatApi} from '@/chat/api'
import {hasNews} from '../arrangeRooms'
import {actionsFacet, type AppAction, type Place} from '../extensionPoints'
import {hasRoomBeside} from '../beside'
import {hasJustLeft, leaveScreen, wayBack} from '../leave'
import {roomHref, routeNow, settingsHref} from '../route'
import {conversationAt, focusAt, focusBack, focusedRow, focusRow, focusSection, GO_TO_NEWEST, isPageBeside, lastRowInSight, letGoOfRows, pageUnder, roomLinks, rowsIn, textBoxIn} from './focus'

/** How many of the first conversations have keys. */
export const MOST_PLACES = 9
export const chatShortcut = (place: number) => `chat-${place}`

const step = (by: 1 | -1) => ({rooms, roomId, open}: Place<'app'>) => {
  const at = roomId === null ? -1 : rooms.indexOf(roomId)
  const next = at < 0 ? rooms.at(by > 0 ? 0 : -1) : rooms[at + by]
  if (next !== undefined) open(roomHref(next))
}

/** Around the end, because the one that's unread can be anywhere. */
const stepToNews = (by: 1 | -1) => ({rooms, roomId, chat, open}: Place<'app'>) => {
  const at = roomId === null ? -1 : rooms.indexOf(roomId)
  const others = [...rooms.slice(at + 1), ...rooms.slice(0, Math.max(at, 0))]
  const isNext = (id: string) => {
    const room = chat.room(id)
    return !!room && hasNews(room)
  }
  const next = by > 0 ? others.find(isNext) : others.findLast(isNext)
  if (next !== undefined) open(roomHref(next))
}

const moveBy = (elements: readonly HTMLElement[], by: 1 | -1) => elements[elements.indexOf(document.activeElement as HTMLElement) + by] as HTMLElement | undefined
const isInRoomList = () => roomLinks().includes(document.activeElement as HTMLElement)
const stepInList = (by: 1 | -1) => () => {
  const next = moveBy(roomLinks(), by)
  next?.focus()
  next?.scrollIntoView({block: 'nearest'})
}
const stepInMessages = (by: 1 | -1) => () => {
  const conversation = conversationAt(document.activeElement)
  const next = moveBy(rowsIn(conversation), by)
  if (next) focusRow(next)
  else if (by > 0) textBoxIn(conversation)?.focus()
}

const isOpen = () => routeNow().panel !== null || routeNow().screen !== null
/** What Escape closes. A page beside the conversation is in nobody's way who writes there. */
const isOver = () => isOpen() && !(isPageBeside() && document.activeElement?.closest('.composer'))
/** Escape belongs to what someone writes in there first. A search can be thrown away. */
const isInFilledField = () => {
  const field = document.activeElement
  return !!field?.matches('textarea, input:is(:not([type]), [type=text], [type=url], [type=email], [type=tel], [type=password], [type=number], [type=datetime-local])') && (field as HTMLInputElement).value !== ''
}
/** Not by its button, which extensions can take away. */
const timelineHere = () => conversationAt(document.activeElement)?.querySelector('.timeline')
/** None while the conversation is opening: what's hidden can't take the focus. */
const lastMessageHere = () => {
  const timeline = timelineHere()
  return timeline && !timeline.hasAttribute('data-opening') ? lastRowInSight(timeline) : undefined
}
const showNewest = () => timelineHere()?.dispatchEvent(new Event(GO_TO_NEWEST))
const isInTextBox = () => {
  const field = document.activeElement
  return !!field && field === textBoxIn(conversationAt(field))
}
const isFreeForEscape = () => !isOver() && (isInTextBox() || !isInFilledField()) && !document.activeElement?.closest('nav')
/** Not in a thread beside it. */
const isAtOlder = (chat: ChatApi) => chat.threads.here === null && routeNow().around !== null
const leave = () => {
  const from = routeNow()
  const {roomId, around, threadId, panel, screen} = from
  if (screen !== null) leaveScreen(true)
  else if (roomId !== null) {
    const [under, isChatInSight] = [pageUnder(), panel !== null && hasRoomBeside()]
    const to = panel === null ? wayBack(roomId, threadId, around).fromThread() : wayBack(roomId, threadId, around).fromPanel(under)
    const isPageNext = to.panel !== null && to.panel === under
    ;(isChatInSight && !isPageNext ? focusBack : focusAt)(to, from)
  }
}

const MOVING = 'Getting around'
const moving = (action: Omit<AppAction, 'about' | 'group'>) => actionsFacet.of({...action, fixed: true, about: 'app', group: MOVING})

/** Those of the shell. Features bring their own. */
export const shellShortcuts = [
  ...Array.from({length: MOST_PLACES}, (_, i) => i + 1).map(place => moving({
    id: chatShortcut(place), keys: [`Mod+${place}`, `Ctrl+${place}`], // Safari keeps ⌘ with a number for its tabs
    label: place === 1 ? `First conversation in the list, and so on up to ${MOST_PLACES}` : `Conversation ${place} in the list`,
    notIn: place === 1 ? ['jump'] : ['jump', 'shortcuts'],
    // Also where there are fewer, or the browser would go to another tab.
    run: ({rooms, open}) => { if (place <= rooms.length) open(roomHref(rooms[place - 1])) },
  })),
  moving({id: 'next-chat', label: 'Next conversation', keys: 'Alt+ArrowDown', run: step(1)}),
  moving({id: 'previous-chat', label: 'Previous conversation', keys: 'Alt+ArrowUp', run: step(-1)}),
  moving({id: 'next-unread', label: 'Next unread conversation', keys: 'Alt+Shift+ArrowDown', run: stepToNews(1)}),
  moving({id: 'previous-unread', label: 'Previous unread conversation', keys: 'Alt+Shift+ArrowUp', run: stepToNews(-1)}),
  moving({id: 'next-part', notIn: ['jump'], label: 'Next part of the window: conversations, messages, text box', keys: 'F6', run: () => focusSection(1)}),
  moving({id: 'previous-part', notIn: ['jump'], label: 'Previous part of the window', keys: 'Shift+F6', run: () => focusSection(-1)}),
  actionsFacet.of({
    fixed: true, about: 'writing', group: MOVING, notIn: ['jump'], id: 'to-messages', label: 'Select the last message, while the text box is empty', keys: 'ArrowUp',
    applies: ({writing: {text, mode}}) => text === '' && mode === null && !!lastMessageHere(),
    run: () => focusRow(lastMessageHere()!),
  }),
  moving({id: 'list-down', label: 'Next in the list of conversations', keys: 'ArrowDown', repeats: true, notIn: ['jump', 'shortcuts'], applies: isInRoomList, run: stepInList(1)}),
  moving({id: 'list-up', label: 'Previous in the list of conversations', keys: 'ArrowUp', repeats: true, notIn: ['jump', 'shortcuts'], applies: isInRoomList, run: stepInList(-1)}),
  moving({id: 'settings', label: 'Settings', keys: 'Mod+,', run: ({open}) => open(settingsHref)}),
  moving({id: 'close', notIn: ['jump'], label: 'Close what’s over the conversation', keys: 'Escape', applies: () => isOver() && !isInFilledField(), run: leave}),
  moving({id: 'close-side', notIn: ['jump'], label: 'Close what’s beside the conversation or over it', keys: 'Mod+.', applies: () => isOpen() || routeNow().threadId !== null, run: leave}),
  actionsFacet.of({about: 'message', notIn: ['menu', 'jump'], id: 'message-above', label: 'Message above', keys: 'ArrowUp', repeats: true, run: stepInMessages(-1)}),
  actionsFacet.of({about: 'message', notIn: ['menu', 'jump'], id: 'message-below', label: 'Message below, and then the text box', keys: 'ArrowDown', repeats: true, run: stepInMessages(1)}),
  actionsFacet.of({
    about: 'message', notIn: ['menu', 'jump'], id: 'message-options', label: 'Everything else you can do with it', keys: 'Enter',
    run: () => focusedRow(document.activeElement)?.querySelector<HTMLElement>(':scope > .bubble .more')?.click(),
  }),
  actionsFacet.of({
    fixed: true, about: 'message', notIn: ['menu', 'jump'], id: 'back-to-writing', label: 'Back to the text box', keys: 'Escape',
    run: () => {
      const box = textBoxIn(conversationAt(document.activeElement))
      if (box) box.focus()
      else letGoOfRows() // a warning can stand in its place, and letters must not go on acting on the message
    },
  }),
  actionsFacet.of({
    about: 'openRoom', id: 'newest', label: 'Go to the newest message', applies: () => (!isOpen() || isPageBeside()) && !!timelineHere()?.hasAttribute('data-away'),
    run: () => void showNewest(),
  }),
  actionsFacet.of({
    // ⌘K has the one above, which does the same there.
    about: 'openRoom', notIn: ['jump'], id: 'to-newest', label: 'Leave the older messages', group: 'Reading', keys: 'Escape',
    applies: ({chat}) => isAtOlder(chat) && isFreeForEscape(),
    run: () => void showNewest(),
  }),
  actionsFacet.of({
    // ⌘K has “Mark as read” already, which does this and is there only if something is unread.
    about: 'openRoom', notIn: ['jump'], id: 'mark-read', label: 'Mark the conversation as read', group: 'Reading', keys: 'Escape',
    applies: ({chat}) => !isAtOlder(chat) && isFreeForEscape(),
    run: async ({chat, roomId}) => {
      if (hasJustLeft()) return
      showNewest()
      await chat.reading.markRead(roomId)
    },
  }),
]
