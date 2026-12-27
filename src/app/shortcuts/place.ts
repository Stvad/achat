import type {ChatApi} from '@/chat/api'
import type {Composers} from '../composers'
import type {MainShortcutPlace, Writing} from '../extensionPoints'
import type {Route} from '../route'
import {conversationAt, focusedRow, goTo, textBoxIn} from './focus'

/** Changes the text box as typing would, so that undo takes it back. It may be that something else has the focus by now. */
const change = (box: HTMLTextAreaElement, {text, start, end}: {text: string; start: number; end: number}) => {
  const before = box.value
  const most = Math.min(before.length, text.length)
  let same = 0
  while (same < most && before[same] === text[same]) same++
  let sameAtEnd = 0
  while (sameAtEnd < most - same && before.at(-1 - sameAtEnd) === text.at(-1 - sameAtEnd)) sameAtEnd++
  const added = text.slice(same, text.length - sameAtEnd)
  box.focus()
  if (text !== before) {
    box.setSelectionRange(same, before.length - sameAtEnd)
    // Deprecated, and still the only thing that undo knows about.
    const done = document.activeElement === box && (added ? document.execCommand?.('insertText', false, added) : document.execCommand?.('delete'))
    if (!done || box.value !== text) {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, text)
      box.dispatchEvent(new Event('input', {bubbles: true}))
    }
  }
  box.setSelectionRange(start, end)
}

interface Around {
  target: Element | null
  route: Route
  viewIn(roomId: string, threadId: string | null): {chat: ChatApi; composers: Composers}
  wholeChat: ChatApi
  rooms: readonly string[]
  show: MainShortcutPlace['show']
}

export const placeAt = ({target, route, viewIn, wholeChat, rooms, show}: Around): MainShortcutPlace => {
  const {roomId} = route
  const conversation = roomId === null ? null : conversationAt(target)
  const threadId = conversation?.matches('.thread') ? route.threadId : null
  const {chat, composers} = roomId === null ? {chat: wholeChat, composers: null} : viewIn(roomId, threadId)
  const id = focusedRow(target)?.dataset.id
  const box = textBoxIn(conversation)
  const text = box?.value
  const writing: Writing | null = box && box === target ? {
    text: box.value, start: box.selectionStart, end: box.selectionEnd, mode: composers!.read(roomId!).mode?.id ?? null,
    // What was written meanwhile, or in another conversation, isn't what this is about.
    change: next => { if (box.isConnected && box.value === text) change(box, next) },
  } : null
  return {
    chat, wholeChat, roomId, threadId, writing, rooms, show,
    message: roomId !== null && id !== undefined ? chat.messages(roomId).find(message => message.id === id) ?? null : null,
    open: goTo,
    compose: mode => {
      composers?.start(mode.message.roomId, mode)
      box?.focus()
    },
    write: words => {
      // Someone can have gone elsewhere since. Then it waits in this conversation's draft.
      if (!box?.isConnected) return composers?.restore(roomId!, {body: words}, null)
      const {value, selectionStart: start, selectionEnd: end} = box
      const cursor = start + words.length
      change(box, {text: value.slice(0, start) + words + value.slice(end), start: cursor, end: cursor})
    },
  }
}
