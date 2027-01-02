import type {LinkSite} from '@/app/extensionPoints'
import type {ChatApi, OutgoingPreview} from '@/chat/api'
import {previewWords} from '@/chat/words'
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
  /** Somebody took it away, and the message is to say so. */
  isOff: boolean
}

const PART = 'link-card'
/** More would fill up the place for texts. */
const MOST_KEPT = 150_000

const toBase64 = async (picture: Blob) => btoa(Array.from(new Uint8Array(await picture.arrayBuffer()), byte => String.fromCharCode(byte)).join(''))
const fromBase64 = (text: string) => new Blob([Uint8Array.from(atob(text), char => char.charCodeAt(0))], {type: 'image/jpeg'})

/** Whether somebody is through with a link: something comes after it, or all of it came at once, as when it's pasted. A word that a phone's
 *  keyboard puts in also comes at once, but not with the beginning of the address. `hadOne`: there was a complete one before, and one pasted over
 *  it can begin in the same way. */
export const isComplete = (before: string, now: string, link: string, hadOne = false): boolean => {
  const start = now.indexOf(link)
  if (/^\S*\s/.test(now.slice(start + link.length))) return true
  const most = Math.min(before.length, now.length)
  let same = 0
  while (same < most && before[same] === now[same]) same++
  let after = 0
  while (after < most - same && before.at(-1 - after) === now.at(-1 - after)) after++
  // The sign before can be one that the link begins with, too, such as the last one of another link.
  const end = now.length - after
  return end >= start + link.length && (same <= start || (hadOne && end - same > 1))
}

const read = (value: unknown): Entry | null => {
  const {link, title, description, picture, isOff} = (typeof value === 'object' && value !== null ? value : {}) as Partial<Record<string, unknown>>
  if (typeof link !== 'string' || !URL.canParse(link) || typeof title !== 'string' || typeof description !== 'string') return null
  let blob: Blob | null = null
  try {
    if (typeof picture === 'string') blob = fromBase64(picture)
  } catch { /* then without it */ }
  return {link, title, description, picture: blob, isOff: isOff === true, address: null}
}

/** The cards of all text boxes of a chat, or of a thread's. `isOn` is the switch in Settings. */
export const createCards = (chat: Pick<ChatApi, 'drafts' | 'linkPreviews'>, {isOn, look = readLink}: {isOn: () => boolean; look?: typeof readLink}) => {
  /** Undefined for a room that nobody has looked at yet, and null where there's no link. */
  const entries = new Map<string, Entry | null>()
  /** As each text was last, to tell what came at once. */
  const texts = new Map<string, string>()
  /** What went last from each, with its words. If they don't get out, they come back. */
  const gone = new Map<string, {entry: Entry; body: string}>()
  const listeners = new Set<() => void>()

  const keep = async (roomId: string, entry: Entry) => {
    const picture = entry.picture && !entry.isOff ? await toBase64(entry.picture) : null
    if (entries.get(roomId) !== entry) return
    const {link, title, description, isOff} = entry
    chat.drafts.save(PART, roomId, {link, title, description, isOff, picture: picture !== null && picture.length <= MOST_KEPT ? picture : null})
  }
  const set = (roomId: string, entry: Entry | null) => {
    if (entry === null && !entries.get(roomId)) return void entries.set(roomId, null)
    entries.set(roomId, entry)
    if (entry) void keep(roomId, entry)
    else chat.drafts.save(PART, roomId, null)
    listeners.forEach(listener => listener())
  }
  /** Changes what's there, if it's still about that link. */
  const change = (roomId: string, link: string, more: Partial<Entry>) => {
    const entry = entries.get(roomId)
    if (entry?.link === link) set(roomId, {...entry, ...more})
  }
  const upload = (roomId: string, link: string, picture: Blob) => {
    chat.linkPreviews.uploadPicture(roomId, picture).then(address => change(roomId, link, {address}), error => console.warn('The picture of a link couldn’t be uploaded', error))
  }
  const take = (roomId: string, link: string) => ({words, picture}: Found) => {
    if (words) change(roomId, link, previewWords(words))
    if (!picture || entries.get(roomId)?.link !== link) return
    change(roomId, link, {picture})
    upload(roomId, link, picture)
  }
  const entryIn = (roomId: string): Entry | null => {
    const known = entries.get(roomId)
    if (known !== undefined) return known
    const kept = read(chat.drafts.saved(PART).get(roomId))
    entries.set(roomId, kept)
    if (kept?.picture && !kept.isOff) upload(roomId, kept.link, kept.picture)
    return kept
  }

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    /** Null while there's nothing to show. */
    current: (roomId: string): Card | null => {
      const entry = entryIn(roomId)
      return entry && !entry.isOff && isOn() && (entry.title || entry.description || entry.picture) ? entry : null
    },
    /** Tells what's in the text box, each time that changes. */
    see: (roomId: string, text: string, sites: readonly LinkSite[]) => {
      const before = texts.get(roomId) ?? ''
      texts.set(roomId, text)
      const entry = entryIn(roomId)
      const link = chat.linkPreviews.linkIn(text)
      if (entry && entry.link === link) return
      const again = gone.get(roomId)
      if (link !== null && again?.entry.link === link && text.includes(again.body)) return set(roomId, again.entry)
      set(roomId, null)
      if (link === null || !isOn() || !isComplete(before, text, link, entry !== null)) return
      set(roomId, {link, title: '', description: '', picture: null, isOff: false, address: null})
      void look(askFor(link, sites), take(roomId, link))
    },
    remove: (roomId: string) => {
      const entry = entryIn(roomId)
      if (entry) set(roomId, {...entry, isOff: true})
    },
    /** What goes along with these words, as far as it's here by now. Nothing waits for it. */
    send: (roomId: string, body: string): OutgoingPreview | null | undefined => {
      const entry = entryIn(roomId)
      if (!entry || !isOn() || chat.linkPreviews.linkIn(body) !== entry.link) return undefined
      gone.set(roomId, {entry, body})
      const {link: url, title, description, address: picture, isOff} = entry
      if (isOff) return null
      return title || description || picture ? {url, title, description, picture} : undefined
    },
  }
}
export type Cards = ReturnType<typeof createCards>
