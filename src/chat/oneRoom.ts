import type {ChatApi, Message} from './api'

/** What an extension of a room gets of the chat. The names and arguments are those of `ChatApi`, so the same
 *  code works for a person's own extension, which has all of it. */
export type RoomChat = Pick<ChatApi, 'subscribe' | 'version' | 'ready' | 'rooms' | 'room' | 'messages' | 'sendText' | 'media'> & {
  reactions: Pick<ChatApi['reactions'], 'canReact' | 'toggle'>
  people: Pick<ChatApi['people'], 'me' | 'inRoom' | 'watch'>
}

const limited = new WeakMap<ChatApi, Map<string, RoomChat>>()
const wholes = new WeakMap<object, ChatApi>()

/**
 * The chat with only one room in it. Code that runs in the page can get around this, so it's no protection.
 * It keeps an extension from reaching further by mistake, and is what a sandbox would hand on.
 */
export const onlyRoom = (chat: ChatApi, roomId: string): RoomChat => {
  const byRoom = limited.get(chat) ?? new Map<string, RoomChat>()
  limited.set(chat, byRoom)
  const known = byRoom.get(roomId)
  if (known) return known
  const isHere = (id: string) => id === roomId
  const here = <Given extends unknown[], Answer>(roomOf: (given: Given) => string, act: (...given: Given) => Promise<Answer>) =>
    async (...given: Given) => {
      if (!isHere(roomOf(given))) throw new Error('An extension of a conversation can’t reach another conversation.')
      return act(...given)
    }
  const ofMessage = ([{roomId: id}]: [Message, ...unknown[]]) => id
  const only: RoomChat = {
    subscribe: chat.subscribe,
    version: chat.version,
    ready: chat.ready,
    rooms: () => chat.rooms().filter(({id}) => isHere(id)),
    room: id => (isHere(id) ? chat.room(id) : null),
    messages: id => (isHere(id) ? chat.messages(id) : []),
    sendText: here(([id]) => id, chat.sendText),
    media: here(ofMessage, chat.media),
    reactions: {
      canReact: message => isHere(message.roomId) && chat.reactions.canReact(message),
      toggle: here(ofMessage, chat.reactions.toggle),
    },
    people: {
      me: chat.people.me,
      inRoom: here(([id]) => id, chat.people.inRoom),
      watch: (id, changed) => (isHere(id) ? chat.people.watch(id, changed) : () => {}),
    },
  }
  byRoom.set(roomId, only)
  wholes.set(only, chat)
  return only
}

/** What others would see, what can't be taken back, and whom to trust, by the part of the chat it's in. */
export const SEEN_BY_OTHERS = {
  attachments: ['send'], places: ['send'], reactions: ['toggle'], outbox: ['retry'], reading: ['markRead', 'setTyping', 'share'], threads: ['markAllRead'], changes: ['edit', 'setCaption', 'addCaption', 'delete'], people: ['invite', 'remove', 'ban', 'unban'],
  joining: ['direct', 'group', 'join', 'leave'], roomSettings: ['rename', 'setTopic', 'setPicture', 'setRole'], roomExtensions: ['put', 'remove'],
  spaces: ['create', 'add', 'remove'], ownProfile: ['rename', 'setPicture'],
  verification: ['start', 'join', 'match', 'differ'], verifyPerson: ['start', 'match', 'differ'], identities: ['acceptChange'], answers: ['send'],
} satisfies {[Part in keyof ChatApi]?: readonly (keyof ChatApi[Part])[]}

type Act = (...given: unknown[]) => Promise<unknown>
type Pass = <Answer>(send: () => Promise<Answer>) => Promise<Answer>

/** The same, but whatever others would see goes through `pass`, which can refuse it. */
export const onlyByTap = <Chat extends ChatApi | RoomChat>(chat: Chat, pass: Pass): Chat => {
  const checked = (act: Act): Act => async (...given) => pass(() => act(...given))
  const parts = Object.entries(SEEN_BY_OTHERS).flatMap(([part, acts]) => {
    const all = (chat as unknown as Record<string, Record<string, Act> | undefined>)[part]
    return all ? [[part, {...all, ...Object.fromEntries(acts.filter(name => all[name]).map(name => [name, checked(all[name])]))}]] : []
  })
  const sendText: ChatApi['sendText'] = async (roomId, text) => {
    if (typeof text?.body !== 'string' || !text.body.trim()) throw new Error('A message needs words in its “body”.')
    return pass(() => chat.sendText(roomId, text))
  }
  const limited = {...chat, ...Object.fromEntries(parts), sendText} as Chat
  if ('threads' in limited) limited.threads = {...limited.threads, in: (roomId, threadId) => onlyByTap((chat as ChatApi).threads.in(roomId, threadId), pass)}
  wholes.set(limited, wholeOf(chat))
  return limited
}

/** For achat's own code that an extension calls with what it got. */
export const wholeOf = (chat: ChatApi | RoomChat): ChatApi => wholes.get(chat) ?? chat as ChatApi
