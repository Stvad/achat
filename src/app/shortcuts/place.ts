import type {ChatApi, Message} from '@/chat/api'
import type {Composers} from '../composers'
import {doesApply, runAction} from '../actions'
import {keyOf, type About, type Action, type ActionOn, type Means, type Subjects, type Writing} from '../extensionPoints'
import type {Route} from '../route'
import type {Sheets} from '../sheets'
import {conversationAt, focusedRow, goTo, textBoxIn} from './focus'

/** Puts words in the place of some others as typing would, so that undo takes it back. */
export const replace = (box: HTMLTextAreaElement, from: number, to: number, words: string) => {
  const text = box.value.slice(0, from) + words + box.value.slice(to)
  box.focus()
  box.setSelectionRange(from, to)
  // Deprecated, and still the only thing that undo knows about.
  const done = document.activeElement === box && (words ? document.execCommand?.('insertText', false, words) : document.execCommand?.('delete'))
  if (!done || box.value !== text) {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, text)
    box.dispatchEvent(new Event('input', {bubbles: true}))
  }
}

/** Changes the text box as typing would, so that undo takes it back. It may be that something else has the focus by now. */
const change = (box: HTMLTextAreaElement, {text, start, end}: {text: string; start: number; end: number}) => {
  const before = box.value
  const most = Math.min(before.length, text.length)
  let same = 0
  while (same < most && before[same] === text[same]) same++
  let sameAtEnd = 0
  while (sameAtEnd < most - same && before.at(-1 - sameAtEnd) === text.at(-1 - sameAtEnd)) sameAtEnd++
  if (text !== before) replace(box, same, before.length - sameAtEnd, text.slice(same, text.length - sameAtEnd))
  else box.focus()
  box.setSelectionRange(start, end)
}

/** Puts words where the cursor is in a text box. Someone can have gone elsewhere since: then they wait in the draft of its conversation. */
export const writeIn = (box: HTMLTextAreaElement | null, words: string, composers: Composers | null, roomId: string | null) => {
  if (!box?.isConnected) return composers?.restore(roomId!, {body: words}, null)
  const {value, selectionStart: start, selectionEnd: end} = box
  const cursor = start + words.length
  change(box, {text: value.slice(0, start) + words + value.slice(end), start: cursor, end: cursor})
}

/** Someone can go elsewhere while an action goes on. Then it doesn't lead them away from there, and opens nothing over it. */
export const whileHere = <Some extends Means['app']>(means: Some): Some => {
  let at = location.hash
  const whileThere = <Given,>(act: (given: Given) => void) => (given: Given) => {
    if (location.hash !== at) return
    act(given)
    at = location.hash // it can have led there itself
  }
  return {...means, open: whileThere(means.open), show: whileThere(means.show)}
}

interface Around {
  target: Element | null
  route: Route
  viewIn(roomId: string, threadId: string | null): {chat: ChatApi; composers: Composers}
  wholeChat: ChatApi
  rooms: readonly string[]
}

/** Where someone is, and what can be done from there. */
export interface Here {
  /** Of the conversation that was used last. In a thread, it's the thread's. */
  chat: ChatApi
  wholeChat: ChatApi
  roomId: string | null
  threadId: string | null
  /** The one that has the focus. */
  message: Message | null
  writing: Writing | null
  /** The conversations as the list shows them. */
  rooms: readonly string[]
  means: Omit<Means['writing'], 'show'>
}

export const hereAt = ({target, route, viewIn, wholeChat, rooms}: Around): Here => {
  const {roomId} = route
  const conversation = roomId === null ? null : conversationAt(target)
  const threadId = conversation?.matches('.thread') ? route.threadId : null
  const {chat, composers} = roomId === null ? {chat: wholeChat, composers: null} : viewIn(roomId, threadId)
  const id = focusedRow(target)?.dataset.id
  const box = textBoxIn(conversation)
  const text = box?.value
  const writing: Writing | null = box && box === target ? {
    text: box.value, start: box.selectionStart, end: box.selectionEnd, mode: composers!.read(roomId!).mode?.id ?? null,
  } : null
  return {
    chat, wholeChat, roomId, threadId, writing, rooms,
    message: roomId !== null && id !== undefined ? chat.messages(roomId).find(message => message.id === id) ?? null : null,
    means: {
      open: goTo,
      compose: mode => {
        composers?.start(roomId!, mode) // not where the message says it's from, which an extension can write
        box?.focus()
      },
      write: words => writeIn(box, words, composers, roomId),
      // What was written meanwhile, or in another conversation, isn't what this is about.
      rewrite: next => { if (writing && box?.isConnected && box.value === text) change(box, next) },
    },
  }
}

/** What an action about this is about here, or null if there's nothing like it. */
export const subjectIn = (about: About, {chat, wholeChat, roomId, threadId, message, writing, rooms}: Here): Subjects[About] | null => {
  const room = roomId === null ? null : wholeChat.room(roomId)
  switch (about) {
    case 'message': return message && {message, chat}
    case 'writing': return writing && {writing, roomId: roomId!, threadId, chat}
    case 'openRoom': return room?.invited === false ? {roomId: roomId!, threadId, chat} : null
    case 'room': return room && {room, chat: wholeChat}
    case 'person': return null
    case 'app': return {roomId, threadId, rooms, chat: wholeChat}
  }
}

/** By what it's about, an action fits what's found for it. The types can't follow that. */
const asAny = (action: Action) => action as ActionOn<About>
export const appliesHere = (action: Action, here: Here): boolean => {
  const subject = subjectIn(action.about, here)
  return subject !== null && doesApply(asAny(action), subject)
}
export const runHere = async (action: Action, here: Here, sheets: Sheets): Promise<void> => {
  const subject = subjectIn(action.about, here)
  if (!subject) throw new Error('That isn’t possible any more.')
  await runAction(asAny(action), {...subject, ...whileHere({...here.means, show: sheets.openerFor(keyOf(action))})})
}
