import type {RoomSummary} from '@/chat/api'
import {mainShortcutsFacet, shortcutsFacet, type MainShortcut, type MainShortcutPlace} from '../extensionPoints'
import {leaveScreen, wayBack} from '../leave'
import {readRoute, roomHref, settingsHref} from '../route'
import {conversationAt, focusAt, focusedRow, focusRow, focusSection, letGoOfRows, roomLinks, rowsIn, textBoxIn} from './focus'

/** How many of the first conversations have keys. */
export const MOST_PLACES = 9
export const chatShortcut = (place: number) => `chat-${place}`

const step = (by: 1 | -1) => ({rooms, roomId, open}: MainShortcutPlace) => {
  const at = roomId === null ? -1 : rooms.indexOf(roomId)
  const next = at < 0 ? rooms.at(by > 0 ? 0 : -1) : rooms[at + by]
  if (next !== undefined) open(roomHref(next))
}

const hasNews = (room: RoomSummary | null) => !!room && (room.invited || room.unread > 0 || room.markedUnread || (room.quietNews && room.notify !== 'none'))
/** Around the end, because the one that's unread can be anywhere. */
const stepToNews = (by: 1 | -1) => ({rooms, roomId, wholeChat, open}: MainShortcutPlace) => {
  const at = roomId === null ? -1 : rooms.indexOf(roomId)
  const others = [...rooms.slice(at + 1), ...rooms.slice(0, Math.max(at, 0))]
  const isNext = (id: string) => hasNews(wholeChat.room(id))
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

const route = () => readRoute(location.hash)
const isOver = () => route().panel !== null || route().screen !== null
/** Escape belongs to what someone writes in there first. A search can be thrown away. */
const isInFilledField = () => {
  const field = document.activeElement
  return !!field?.matches('textarea, input:is(:not([type]), [type=text], [type=url], [type=email], [type=tel], [type=password], [type=number], [type=datetime-local])') && (field as HTMLInputElement).value !== ''
}
const leave = () => {
  const from = route()
  const {roomId, threadId, panel, screen} = from
  if (screen !== null) focusAt(leaveScreen(), from)
  else if (roomId !== null) focusAt(panel === null ? wayBack(roomId, threadId).fromThread() : wayBack(roomId, threadId).fromPanel(), from)
}

const MOVING = 'Getting around'
const moving = (shortcut: Omit<MainShortcut, 'group'>) => mainShortcutsFacet.of({...shortcut, group: MOVING})
const MESSAGE = 'On a message' as const

/** Those of the shell. Features bring their own. */
export const shellShortcuts = [
  ...Array.from({length: MOST_PLACES}, (_, i) => i + 1).map(place => moving({
    id: chatShortcut(place), keys: [`Mod+${place}`, `Ctrl+${place}`], // Safari keeps ⌘ with a number for its tabs
    label: place === 1 ? `First conversation in the list, and so on up to ${MOST_PLACES}` : `Conversation ${place} in the list`,
    listed: place === 1,
    // Also where there are fewer, or the browser would go to another tab.
    run: ({rooms, open}) => { if (place <= rooms.length) open(roomHref(rooms[place - 1])) },
  })),
  moving({id: 'next-chat', label: 'Next conversation', keys: 'Alt+ArrowDown', run: step(1)}),
  moving({id: 'previous-chat', label: 'Previous conversation', keys: 'Alt+ArrowUp', run: step(-1)}),
  moving({id: 'next-unread', label: 'Next unread conversation', keys: 'Alt+Shift+ArrowDown', run: stepToNews(1)}),
  moving({id: 'previous-unread', label: 'Previous unread conversation', keys: 'Alt+Shift+ArrowUp', run: stepToNews(-1)}),
  moving({id: 'next-part', label: 'Next part of the window: conversations, messages, text box', keys: 'F6', run: () => focusSection(1)}),
  moving({id: 'previous-part', label: 'Previous part of the window', keys: 'Shift+F6', run: () => focusSection(-1)}),
  // F6 takes two hands on a Mac's own keyboard.
  moving({id: 'to-messages', label: 'From an empty text box to the messages', keys: 'Mod+ArrowUp', where: 'writing', applies: ({writing}) => writing!.text === '', run: () => focusSection(-1)}),
  moving({id: 'list-down', label: 'Next in the list of conversations', keys: 'ArrowDown', repeats: true, listed: false, applies: isInRoomList, run: stepInList(1)}),
  moving({id: 'list-up', label: 'Previous in the list of conversations', keys: 'ArrowUp', repeats: true, listed: false, applies: isInRoomList, run: stepInList(-1)}),
  moving({id: 'settings', label: 'Settings', keys: 'Mod+,', run: ({open}) => open(settingsHref)}),
  moving({id: 'close', label: 'Close what’s over the conversation', keys: 'Escape', applies: () => isOver() && !isInFilledField(), run: leave}),
  moving({id: 'close-side', label: 'Close the thread', keys: 'Mod+.', applies: () => isOver() || route().threadId !== null, run: leave}),
  shortcutsFacet.of({id: 'message-above', label: 'Message above', group: MESSAGE, where: 'message', keys: 'ArrowUp', repeats: true, run: stepInMessages(-1)}),
  shortcutsFacet.of({id: 'message-below', label: 'Message below, and then the text box', group: MESSAGE, where: 'message', keys: 'ArrowDown', repeats: true, run: stepInMessages(1)}),
  shortcutsFacet.of({
    id: 'message-options', label: 'Everything else you can do with it', group: MESSAGE, where: 'message', keys: 'Enter',
    run: () => focusedRow(document.activeElement)?.querySelector<HTMLElement>(':scope > .bubble > .more')?.click(),
  }),
  mainShortcutsFacet.of({
    id: 'back-to-writing', label: 'Back to the text box', group: MESSAGE, where: 'message', keys: 'Escape',
    run: () => {
      const box = textBoxIn(conversationAt(document.activeElement))
      if (box) box.focus()
      else letGoOfRows() // a warning can stand in its place, and letters must not go on acting on the message
    },
  }),
  shortcutsFacet.of({
    id: 'mark-read', label: 'Mark the conversation as read', group: 'Reading', where: 'conversation', keys: 'Escape',
    applies: ({writing}) => !isOver() && (writing !== null || !isInFilledField()) && !document.activeElement?.closest('nav'),
    run: async ({chat, roomId}) => {
      conversationAt(document.activeElement)?.querySelector<HTMLElement>('.to-newest')?.click()
      await chat.reading.markRead(roomId!)
    },
  }),
]
