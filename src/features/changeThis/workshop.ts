import type {ChatApi, RoomSummary} from '@/chat/api'
import {markOfRoom} from '../../../shared/workshop'

/** `in`: the person is in the conversation where Claude takes requests. `unreachable`: achat couldn't ask which one that is. */
export type Whereabouts = 'in' | 'out' | 'looking' | 'unreachable'

const KEY = 'achat.asks-claude-in'
const PATIENCE_MS = 15_000
const isMark = (mark: unknown): mark is string => typeof mark === 'string' && /^[0-9a-f]{64}$/.test(mark)
/** Where something can be sent now. Being invited isn't enough: anybody can do that. */
const isUsable = (room: RoomSummary | null): room is RoomSummary => !!room && !room.invited && !room.replaced

/** What the Worker says of it (`markOfRoom`). Null if there's none, and undefined while that isn't known. */
let mark: string | null | undefined
let isAsking = false
/** The person's own conversations, and what each would be called by the Worker. */
let chat: ChatApi | null = null
let marks = new Map<string, string>()
let unmarked = 0
const listeners = new Set<() => void>()
const tell = () => listeners.forEach(listener => listener())

const ask = async () => {
  if (isAsking) return
  isAsking = true
  tell()
  try {
    const {room} = await (await fetch('/claude/workshop', {signal: AbortSignal.timeout(PATIENCE_MS)})).json() as {room?: unknown}
    if (room !== null && !isMark(room)) throw new Error('That’s no answer')
    mark = room
    if (room) localStorage.setItem(KEY, room)
    else localStorage.removeItem(KEY)
  } catch (error) {
    console.warn('achat couldn’t ask where Claude is', error) // what was known before still counts
  } finally {
    isAsking = false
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
    const kept = localStorage.getItem(KEY)
    ;[chat, marks, unmarked, mark] = [whole, new Map(), 0, isMark(kept) ? kept : undefined]
    const mine = marks
    const seen = new Set<string>()
    let last: readonly RoomSummary[] | null = null
    const look = () => {
      if (!whole.ready() || whole.rooms() === last) return
      last = whole.rooms()
      for (const {id} of last) {
        if (seen.has(id)) continue
        seen.add(id)
        unmarked++
        void markOfRoom(id).then(of => {
          if (mine !== marks) return
          marks.set(of, id)
          if (!--unmarked) tell()
        })
      }
    }
    let said: Whereabouts | null = null
    const follow = () => {
      look()
      const now = workshop.where()
      if (now !== said) tell()
      said = now
    }
    follow()
    void ask()
    const stop = whole.subscribe(follow)
    return () => {
      stop()
      if (mine !== marks) return
      ;[chat, marks] = [null, new Map()]
      tell()
    }
  },
  room: (): RoomSummary | null => {
    const id = mark && marks.get(mark)
    const room = id && chat ? chat.room(id) : null
    return isUsable(room) ? room : null
  },
  where: (): Whereabouts => {
    if (workshop.room()) return 'in'
    if (mark === undefined) return isAsking ? 'looking' : 'unreachable'
    return mark !== null && (!chat?.ready() || unmarked > 0) ? 'looking' : 'out'
  },
  /** Once more, unless it's known to be there. */
  askAgain: () => { if (!workshop.room()) void ask() },
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  },
}
/** For signing out. Before 28 December 2026, there was a key for each person, with the conversation that they had picked. */
export const forgetWorkshop = async () => Object.keys(localStorage).filter(key => key.startsWith(KEY)).forEach(key => localStorage.removeItem(key))
