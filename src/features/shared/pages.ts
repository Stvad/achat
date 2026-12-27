import {useCallback, useEffect, useRef, useState, useSyncExternalStore} from 'react'
import {useChat, useChatData, useWholeChat} from '@/app/context'
import type {ChatApi, Message, SharedItem, SharedKind} from '@/chat/api'

const FIRST = 60
/** The engine lists a new message, or drops a deleted one, a moment after the chat shows it, and doesn't say when. */
const LISTED_MS = 1000

interface Page {
  items: readonly SharedItem[]
  /** What the chat has loaded. */
  messages: readonly Message[]
  /** Whether this device has more, further back. */
  more: boolean
  /** Goes up with each reading that goes further back. */
  depth: number
  /** Reads further back than `depth`, however often it's called until that's done. */
  grow(): void
  error: string | null
  /** After an error. */
  retry(): void
}
interface Known {
  limit: number
  read: {items: readonly SharedItem[]; more: boolean; limit: number} | null
}

/** What was read, so that coming back from a photo or a message leads to the same place in the list. */
const knownIn = new WeakMap<ChatApi, Map<string, Known>>()
const knownOf = (chat: ChatApi, key: string): Known => {
  const all = knownIn.get(chat) ?? new Map<string, Known>()
  knownIn.set(chat, all)
  const known = all.get(key) ?? {limit: FIRST, read: null}
  all.set(key, known)
  return known
}

/** The newest photos, files or links of a room, and more once `grow` is called. Null until they're read. It reads again when
 *  the chat changes, and while this device is still fetching older messages. */
export const useShared = (roomId: string, kind: SharedKind): Page | null => {
  const chat = useChat()
  const known = knownOf(chat, `${kind} ${roomId}`)
  const [limit, setLimit] = useState(known.limit)
  const [read, setRead] = useState(known.read)
  const [error, setError] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  const retry = useCallback(() => setRound(n => n + 1), [])
  const indexed = useChatData(c => c.search.index()?.messages, [])
  const whole = useWholeChat()
  const messages = useSyncExternalStore(whole.subscribe, () => whole.messages(roomId))
  useEffect(() => {
    const later = setTimeout(retry, LISTED_MS)
    return () => clearTimeout(later)
  }, [messages, retry])
  const reads = useRef({begun: 0, shown: 0})
  useEffect(() => {
    // The next one can begin before this one is done, again and again. So only what's older than what shows is dropped.
    const mine = ++reads.current.begun
    const show = (act: () => void) => {
      if (mine < reads.current.shown) return
      reads.current.shown = mine
      act()
    }
    chat.shared.list(roomId, kind, limit).then(
      ({items, more}) => show(() => {
        const now = {items, more, limit}
        Object.assign(known, {limit, read: now})
        setRead(now)
        setError(null)
      }),
      (e: Error) => show(() => setError(e.message)),
    )
  }, [chat, roomId, kind, limit, indexed, round, known])
  const depth = read?.limit ?? 0
  // Twice as many, because each time it reads all of them.
  const grow = useCallback(() => setLimit(depth * 2), [depth])
  if (!read && error === null) return null
  return {items: read?.items ?? [], messages, more: read?.more ?? false, depth, grow, error, retry}
}
