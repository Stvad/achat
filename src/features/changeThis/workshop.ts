import type {ChatApi, RoomSummary} from '@/chat/api'
import {markOfRoom} from '../../../shared/workshop'

/** `in`: the person is in the conversation where Claude takes requests. `off`: there's none for anybody. `unreachable`: achat couldn't
 *  ask which one it is. */
export type Whereabouts = 'in' | 'out' | 'off' | 'looking' | 'unreachable'

const KEY = 'achat.asks-claude-in'
/** Before 28 December 2026, the conversation that somebody had picked by hand was kept for each person. */
const dropPicked = () => Object.keys(localStorage).filter(key => key.startsWith(`${KEY} `)).forEach(key => localStorage.removeItem(key))
const PATIENCE_MS = 15_000
const isMark = (mark: unknown): mark is string => typeof mark === 'string' && /^[0-9a-f]{64}$/.test(mark)
/** Where something can be sent now. Being invited isn't enough: anybody can do that. */
const isUsable = (room: RoomSummary | null): room is RoomSummary => !!room && !room.invited && !room.replaced

/** What the Worker says of it (`markOfRoom`). Null if there's none, and undefined while that isn't known. */
let mark: string | null | undefined
/** For whom achat is asking the Worker just now. */
let asking: ChatApi | null = null
/** The person's own conversations, and what each would be called by the Worker. */
let chat: ChatApi | null = null
let marks = new Map<string, string>()
let seen = new Set<string>()
/** That was all of them once. After that, a new one is no reason to say that achat is looking. */
let hasLooked = false
let now: Whereabouts = 'unreachable'
const listeners = new Set<() => void>()
const tell = () => {
  now = findOut()
  listeners.forEach(listener => listener())
}
const findOut = (): Whereabouts => {
  if (workshop.room()) return 'in'
  if (mark === undefined) return asking ? 'looking' : 'unreachable'
  if (mark === null) return 'off'
  return hasLooked ? 'out' : 'looking'
}

const ask = async () => {
  const asker = chat
  if (!asker || asking === asker) return
  asking = asker
  tell()
  try {
    const {room} = await (await fetch('/claude/workshop', {signal: AbortSignal.timeout(PATIENCE_MS)})).json() as {room?: unknown}
    if (room !== null && !isMark(room)) throw new Error('That’s no answer')
    if (asker !== chat) return // signed out since, and nothing of it stays
    mark = room
    if (room) localStorage.setItem(KEY, room)
    else localStorage.removeItem(KEY)
  } catch (error) {
    console.warn('achat couldn’t ask where Claude is', error) // what was known before still counts
  } finally {
    if (asking === asker) asking = null
    tell()
  }
}

/**
 * The conversation where Claude takes requests, for whoever is in it. The Worker that achat comes from says how to recognize it, and
 * nothing that's in a room counts: not its name, nor who seems to be there. So nobody can invite people to one that only looks like it.
 */
export const workshop = {
  /** For as long as somebody is signed in. */
  start: (whole: ChatApi) => {
    dropPicked()
    const kept = localStorage.getItem(KEY)
    ;[chat, marks, seen, hasLooked, mark] = [whole, new Map(), new Set(), false, isMark(kept) ? kept : undefined]
    const [mine, known] = [marks, seen] // hashes can come after whoever is next has signed in
    const follow = () => {
      if (whole.ready()) for (const {id} of whole.rooms()) {
        if (known.has(id)) continue
        known.add(id)
        void markOfRoom(id).then(of => {
          mine.set(of, id)
          if (mine === marks && mine.size === known.size) hasLooked = true
          if (of === mark || mine.size === known.size) tell()
        })
      }
      if (whole.ready() && !known.size) hasLooked = true
      tell()
    }
    follow()
    void ask()
    const stop = whole.subscribe(follow)
    addEventListener('online', workshop.askAgain)
    return () => {
      stop()
      removeEventListener('online', workshop.askAgain)
      ;[chat, marks, seen] = [null, new Map(), new Set()]
      tell()
    }
  },
  room: (): RoomSummary | null => {
    const id = mark && marks.get(mark)
    const room = id && chat ? chat.room(id) : null
    return isUsable(room) ? room : null
  },
  /** Asked for each message that's drawn. */
  where: (): Whereabouts => now,
  /** It can have changed since achat was opened. What was known counts meanwhile. */
  askAgain: () => void ask(),
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  },
}
/** For signing out. */
export const forgetWorkshop = async () => {
  dropPicked()
  localStorage.removeItem(KEY)
}
