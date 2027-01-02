import type {ChatApi, RoomSummary} from '@/chat/api'
import type {createOwn} from './own'

type Own = Pick<ReturnType<typeof createOwn>, 'isFollowing'> & {ofRooms: Pick<ReturnType<typeof createOwn>['ofRooms'], 'inUse' | 'opened'>}
type Chat = Pick<ChatApi, 'whoHas' | 'live' | 'room'> & {people: Pick<ChatApi['people'], 'me'>; reading: Pick<ChatApi['reading'], 'sharing'>}

/** What the person has on there, by its id: the message with the version that they have, or null for one that's off. */
type OnThere = ReadonlyMap<string, string | null>
/** In threads doesn't count: whatever is told is in the conversation itself. */
const hasUnread = ({unreadInRoom, quietNews, newOnlyInThreads}: RoomSummary) => unreadInRoom > 0 || (quietNews && !newOnlyInThreads)

/**
 * Tells each conversation which of its extensions the person has on, and in which version (docs/decisions/0036-who-has-an-extension-on.md). Of their own it says nothing.
 *
 * It looks when a conversation is opened for the first time since achat started, and whenever something was decided about one, on whichever device. It tells only what the
 * conversation doesn't know yet, or the devices of one person would all tell it. They go by the same list, so if one of them tells something old, it tells the newer once it
 * hears of that.
 *
 * It waits until nothing there is unread: to the others, whatever somebody sends looks as if they had read all before it.
 */
export const createTelling = (own: Own, chat: Chat) => {
  /** By the room: what was on when this last looked, whether it has looked since the conversation was opened, and whether that has to hear of something. */
  const seen = new Map<string, {on: OnThere; isOpened: boolean; isDue: boolean}>()
  const failed = new Set<string>()
  let wasLive = false
  let isLooking = false

  const note = (roomId: string, on: OnThere) => {
    const {on: before = on, isOpened = false, isDue = false} = seen.get(roomId) ?? {}
    const isDecided = [...on].some(([id, eventId]) => before.get(id) !== eventId)
    // Whoever reads in private mustn't be seen to open a chat. What they decide there, they know to be told.
    const isNewlyOpened = !isOpened && own.ofRooms.opened().has(roomId) && chat.reading.sharing().reading
    seen.set(roomId, {on, isOpened: isOpened || isNewlyOpened, isDue: isDue || isDecided || isNewlyOpened})
  }
  const tell = (roomId: string, on: OnThere) => {
    const room = chat.room(roomId)
    if (!room || room.invited || room.replaced || hasUnread(room)) return
    const said = chat.whoHas.in(roomId)
    if (!said) return // once it's known, this is called again
    seen.get(roomId)!.isDue = false
    const mine = said.get(chat.people.me)
    if ([...on].every(([id, eventId]) => (mine?.get(id) ?? null) === eventId)) return
    chat.whoHas.tell(roomId, new Map([...on].flatMap(([id, eventId]) => (eventId ? [[id, eventId]] : [])))).catch(error => {
      console.warn('A conversation couldn’t be told which extensions are on', error)
      failed.add(roomId)
    })
  }

  return {
    look: () => {
      const inUse = own.ofRooms.inUse()
      if (isLooking || !inUse.size) return
      isLooking = true // telling changes the chat, which calls this
      try {
        for (const [roomId, on] of inUse) if (on) note(roomId, on)
        const isLive = own.isFollowing() && chat.live()
        if (isLive && !wasLive) {
          for (const roomId of failed) seen.get(roomId)!.isDue = true
          failed.clear()
        }
        wasLive = isLive
        if (isLive) for (const [roomId, on] of inUse) if (on && seen.get(roomId)!.isDue) tell(roomId, on)
      } finally {
        isLooking = false
      }
    },
  }
}
