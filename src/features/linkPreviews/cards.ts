import type {LinkSite} from '@/app/extensionPoints'
import type {ChatApi, OutgoingPreview} from '@/chat/api'
import {linkIn, previewWords} from '@/chat/words'
import {readLink, type Found} from './readLinks'
import {askFor} from './sites'

/** What's above a text box for a link in it. */
export interface Card {
  link: string
  title: string
  description: string
  picture: Blob | null
  /** Where the picture is for `OutgoingText`, once it's on the server. A message that's sent before goes without it. */
  address: string | null
}
interface Entry extends Card {
  /** Its site was asked. Not as long as somebody is still writing it. */
  isAsked: boolean
  /** Somebody took it away, and the message is to say so. */
  isOff: boolean
}

const PART = 'link-card'

/** Whether somebody is through with a link: it was pasted, or they went on with something else and there's a gap after it. A word that a phone's
 *  keyboard puts in also comes at once, but not with the beginning of the address. `hadOne`: there was a complete one before, and one pasted
 *  over it can begin in the same way. */
export const isComplete = (before: string, now: string, link: string, hadOne = false): boolean => {
  const [start, end] = [now.indexOf(link), now.indexOf(link) + link.length]
  const most = Math.min(before.length, now.length)
  let from = 0
  while (from < most && before[from] === now[from]) from++
  let after = 0
  while (after < most - from && before.at(-1 - after) === now.at(-1 - after)) after++
  /** What's new is from `from` up to there. */
  const to = now.length - after
  const isPasted = to >= end && (from <= start || (hadOne && to - from > 1))
  // A full stop right after it can be the beginning of what's next in the address.
  const gap = end + now.slice(end).search(/\s|$/)
  return isPasted || (gap < now.length && (from >= gap || to <= start))
}

const isKnown = ({title, description, picture}: Card) => !!(title || description || picture)

const read = (value: unknown): Entry | null => {
  const {link, title, description, isAsked, isOff} = (typeof value === 'object' && value !== null ? value : {}) as Partial<Record<string, unknown>>
  if (typeof link !== 'string' || !URL.canParse(link) || typeof title !== 'string' || typeof description !== 'string') return null
  return {link, title, description, picture: null, address: null, isAsked: isAsked === true, isOff: isOff === true}
}

/** The cards of all text boxes of a chat, or of a thread's. `isOn` is the switch in Settings. */
export const createCards = (chat: Pick<ChatApi, 'drafts' | 'linkPreviews'>, {isOn, look = readLink}: {isOn: () => boolean; look?: typeof readLink}) => {
  /** Null where there's no link. */
  const entries = new Map<string, Entry | null>()
  /** As each text was last, to tell what came at once. */
  const texts = new Map<string, string>()
  /** What's on its way out of each, with its words. If they don't get out, they come back. */
  const leaving = new Map<string, {entry: Entry; body: string}>()
  const listeners = new Set<() => void>()

  const entryIn = (roomId: string): Entry | null => {
    if (!entries.has(roomId)) entries.set(roomId, read(chat.drafts.saved(PART).get(roomId)))
    return entries.get(roomId)!
  }
  /** What's leaving, too: if achat closes before it got out, its words are in the box again. Without the picture, which could take the place of
   *  somebody's words on the device. */
  const keep = (roomId: string) => {
    const entry = entryIn(roomId) ?? leaving.get(roomId)?.entry
    chat.drafts.save(PART, roomId, entry ? {link: entry.link, title: entry.title, description: entry.description, isAsked: entry.isAsked, isOff: entry.isOff} : null)
  }
  const set = (roomId: string, entry: Entry | null) => {
    if (entry === entryIn(roomId)) return
    entries.set(roomId, entry)
    keep(roomId)
    listeners.forEach(listener => listener())
  }
  /** Changes what's there, if it's still about that link. */
  const change = (roomId: string, link: string, more: Partial<Entry>): boolean => {
    const entry = entries.get(roomId)
    if (entry?.link !== link) return false
    set(roomId, {...entry, ...more})
    return true
  }
  const take = (roomId: string, link: string) => ({words, picture}: Found) => {
    if (words) change(roomId, link, previewWords(words))
    if (!picture || !change(roomId, link, {picture})) return
    chat.linkPreviews.uploadPicture(roomId, picture).then(address => change(roomId, link, {address}), error => console.warn('The picture of a link couldn’t be uploaded', error))
  }

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    /** Null while there's nothing to show. */
    current: (roomId: string): Card | null => {
      const entry = entryIn(roomId)
      return entry && !entry.isOff && isOn() && isKnown(entry) ? entry : null
    },
    /** Tells what's in the text box, each time that changes. */
    see: (roomId: string, text: string, sites: readonly LinkSite[]) => {
      const [before, entry, link] = [texts.get(roomId) ?? '', entryIn(roomId), linkIn(text)]
      const isFirst = !texts.has(roomId)
      texts.set(roomId, text)
      if (link === null || !isOn()) return set(roomId, null)
      const isSame = entry?.link === link
      const back = leaving.get(roomId)
      if (!isSame && back?.entry.link === link && text.includes(back.body) && (isKnown(back.entry) || back.entry.isOff)) return set(roomId, back.entry)
      // After a restart, all of the text comes at once, and it was being written.
      const isToAsk = isSame ? !entry.isAsked && !isFirst && isComplete(before, text, link) : isComplete(before, text, link, entry?.isAsked)
      if (isSame && !isToAsk) return
      set(roomId, {...(isSame ? entry : {link, title: '', description: '', picture: null, address: null, isOff: false}), isAsked: isToAsk})
      if (isToAsk) void look(askFor(link, sites), take(roomId, link))
    },
    remove: (roomId: string) => {
      const entry = entryIn(roomId)
      if (entry) set(roomId, {...entry, isOff: true})
    },
    /** What goes along with these words, as far as it's here by now. Nothing waits for it. */
    send: (roomId: string, body: string): OutgoingPreview | null | undefined => {
      const entry = entryIn(roomId)
      if (!entry || !isOn() || linkIn(body) !== entry.link) return undefined
      leaving.set(roomId, {entry, body})
      const {link: url, title, description, address: picture, isOff} = entry
      if (isOff) return null
      return title || description || picture ? {url, title, description, picture} : undefined
    },
    /** They got out. */
    sent: (roomId: string) => {
      if (leaving.delete(roomId)) keep(roomId)
    },
  }
}
export type Cards = ReturnType<typeof createCards>
