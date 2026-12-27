import type {ChatApi} from '@/chat/api'
import type {Composers} from '../composers'
import {doesApply, GONE, labelOf, runAction} from '../actions'
import {keyOf, type About, type Action, type ActionOn, type Means, type Subjects, type Writing} from '../extensionPoints'
import {readRoute, type Route} from '../route'
import type {Missed, Sheets, Shown} from '../sheets'
import {conversationAt, focusedRow, goTo, textBoxIn} from './focus'
import {isWrittenIn, quietly, sinceNow} from './typing'

const setValue = (box: HTMLTextAreaElement, text: string) => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, text)
  box.dispatchEvent(new Event('input', {bubbles: true}))
}
const isBusyElsewhere = (box: HTMLTextAreaElement | null) => document.activeElement !== box && isWrittenIn(document.activeElement)

/** Puts words in the place of some others as typing would, so that undo takes it back. */
export const replace = (box: HTMLTextAreaElement, from: number, to: number, words: string) => {
  const text = box.value.slice(0, from) + words + box.value.slice(to)
  box.focus()
  box.setSelectionRange(from, to)
  // Deprecated, and still the only thing that undo knows about.
  const done = document.activeElement === box && (words ? document.execCommand?.('insertText', false, words) : document.execCommand?.('delete'))
  if (!done || box.value !== text) setValue(box, text)
}

/** Changes the text box as typing would, so that undo takes it back. Undo doesn't know of it if somebody writes elsewhere by
 *  now, because then the focus stays there. */
const change = (box: HTMLTextAreaElement, {text, start, end}: {text: string; start: number; end: number}) => quietly(() => {
  const before = box.value
  if (isBusyElsewhere(box)) {
    setValue(box, text)
    return box.setSelectionRange(start, end)
  }
  const most = Math.min(before.length, text.length)
  let same = 0
  while (same < most && before[same] === text[same]) same++
  let sameAtEnd = 0
  while (sameAtEnd < most - same && before.at(-1 - sameAtEnd) === text.at(-1 - sameAtEnd)) sameAtEnd++
  if (text !== before) replace(box, same, before.length - sameAtEnd, text.slice(same, text.length - sameAtEnd))
  else box.focus()
  box.setSelectionRange(start, end)
})

/** Puts words where the cursor is in a text box. Someone can have gone elsewhere since: then they wait in the draft of its conversation. */
export const writeIn = (box: HTMLTextAreaElement | null, words: string, composers: Composers | null, roomId: string | null) => {
  if (!box?.isConnected) return composers?.restore(roomId!, {body: words}, null)
  const {value, selectionStart: start, selectionEnd: end} = box
  const cursor = start + words.length
  change(box, {text: value.slice(0, start) + words + value.slice(end), start: cursor, end: cursor})
}

/** The conversation, or the screen without one. A thread or a panel is still the same place. */
const whereabouts = () => {
  const {roomId, screen} = readRoute(location.hash)
  return roomId ?? `screen ${screen}`
}
/** For one thing that someone does. If that takes a moment, they can have gone elsewhere, opened something or begun to write. Then
 *  `open` and `show` only offer it, and `compose` only says that it didn't start (`Missed`): the next key would be for what they
 *  don't expect. */
export const whileHere = <Some extends Omit<Means['app'], 'show'> & Partial<Pick<Means['openRoom'], 'compose'>>>(means: Some, sheets: Sheets, by: Shown['by'] = null): Some & Means['app'] => {
  let [at, address] = [whereabouts(), location.hash]
  const [me, showNow, isWriting] = [Symbol(), sheets.openerFor(by), sinceNow()]
  const action = by && [by.id, by.here.roomId, by.here.messageId].join(' ')
  /** It can have led there itself. */
  const isHere = () => { [at, address] = [whereabouts(), location.hash] }
  const isOver = () => document.querySelector('dialog[open]') !== null && !showNow.isShown()
  const whileThere = <Given,>(act: (given: Given) => void, offer: (given: Given) => Omit<Missed, 'by' | 'action'> | null) => (given: Given) => {
    if (whereabouts() !== at || isOver() || (isWriting() && !showNow.isShown())) {
      const missed = offer(given)
      return missed && sheets.miss({by: me, action, ...missed})
    }
    act(given)
    isHere()
  }
  return {
    ...means,
    open: whileThere(means.open, href => (href === location.hash ? null : {what: href, words: 'What you asked for is ready, in another place.', offer: {button: 'Go there', see: () => {
      means.open(href)
      isHere()
    }}})),
    show: whileThere(sheet => {
      sheets.cameAnyway({action, what: sheet.label})
      showNow(sheet)
    }, sheet => ({what: sheet.label, words: `“${sheet.label.trim() || 'Something'}” is ready.`, offer: {button: 'Show', see: () => {
      if (whereabouts() !== at) means.open(address) // it's about the conversation there
      showNow(sheet)
    }}})),
    ...(means.compose && {compose: whileThere(means.compose, ({label}) => ({what: label, words: `“${label}” didn’t start, because you were doing something else.`}))}),
  }
}

interface Around {
  target: Element | null
  route: Route
  viewIn(roomId: string, threadId: string | null, around?: string | null): {chat: ChatApi; composers: Composers}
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
  /** The message that has the focus, by achat's own id. */
  messageId: string | null
  /** Where that is, which can be around an old message. */
  messageChat: ChatApi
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
  const messageChat = roomId !== null && threadId === null ? viewIn(roomId, null, route.around).chat : chat
  const box = textBoxIn(conversation)
  const text = box?.value
  const writing: Writing | null = box && box === target ? {
    text: box.value, start: box.selectionStart, end: box.selectionEnd, mode: composers!.read(roomId!).mode?.id ?? null,
  } : null
  return {
    chat, messageChat, wholeChat, roomId, threadId, writing, rooms,
    messageId: focusedRow(target)?.dataset.id ?? null,
    means: {
      open: goTo,
      compose: mode => {
        composers?.start(roomId!, mode) // not where the message says it's from, which an extension can write
        if (!isBusyElsewhere(box)) box?.focus()
      },
      write: words => writeIn(box, words, composers, roomId),
      // What was written meanwhile, or in another conversation, isn't what this is about.
      rewrite: next => { if (writing && box?.isConnected && box.value === text) change(box, next) },
    },
  }
}

/** What an action is about here, or null if there's nothing like it, for example any more: it can be asked again later. */
const SUBJECTS: {readonly [Of in About]: (here: Here) => Subjects[Of] | null} = {
  message: ({messageChat: chat, roomId, messageId}) => {
    const message = roomId !== null && messageId !== null && chat.messages(roomId).find(({id}) => id === messageId)
    return message ? {message, chat} : null
  },
  writing: ({chat, roomId, threadId, writing}) => writing && {writing, roomId: roomId!, threadId, chat},
  openRoom: ({chat, wholeChat, roomId, threadId}) => (roomId !== null && wholeChat.room(roomId)?.invited === false ? {roomId, threadId, chat} : null),
  room: ({wholeChat: chat, roomId}) => {
    const room = roomId === null ? null : chat.room(roomId)
    return room && {room, chat}
  },
  person: () => null,
  app: ({wholeChat: chat, roomId, threadId, rooms}) => ({roomId, threadId, rooms, chat}),
}
/** By what it's about, an action fits what's found for it. The types can't follow that. */
const asAny = (action: Action) => action as ActionOn<About>
export const appliesHere = (action: Action, here: Here): boolean => {
  const subject = SUBJECTS[action.about](here)
  return subject !== null && doesApply(asAny(action), subject)
}
/** Its words there, or null if it doesn't apply. */
export const labelHere = (action: Action, here: Here): string | null => {
  const subject = SUBJECTS[action.about](here)
  return subject && doesApply(asAny(action), subject) ? labelOf(asAny(action), subject) : null
}
export const runHere = async (action: Action, here: Here, sheets: Sheets): Promise<void> => {
  const subject = SUBJECTS[action.about](here)
  if (!subject) throw new Error(GONE)
  await runAction(asAny(action), {...subject, ...whileHere(here.means, sheets, {id: keyOf(action), here})})
}
