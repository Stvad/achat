import {useState, useSyncExternalStore} from 'react'
import {useAction, usePlaceOf} from '@/app/actions'
import {useChatData, useWholeChat} from '@/app/context'
import {formatTime} from '@/app/dates'
import {actionsFacet, messageExtrasFacet, messageMarksFacet} from '@/app/extensionPoints'
import {Picture} from '@/app/Picture'
import {personHref} from '@/app/route'
import {sentMark} from '@/app/sentMark'
import {plainName} from '@/app/TrustSign'
import {Day} from '@/app/When'
import type {ChatApi, Message, Person, Seen} from '@/chat/api'
import {PersonRow} from '../PersonSearch'

/** The others are a number. */
const MOST_FACES = 5
const WHO_READ = 'who-read'

const asStranger = (id: string): Person => ({id, name: id, me: false, picture: null})
/** Who is in a conversation, once for all the faces in there: whoever reads on has theirs under another message, with their picture at once. */
const createPeople = (chat: ChatApi, roomId: string) => {
  const listeners = new Set<() => void>()
  let now: ReadonlyMap<string, Person> = new Map()
  let stop = () => {}
  const load = () => void chat.people.inRoom(roomId).then(people => {
    now = new Map(people.map(person => [person.id, person]))
    listeners.forEach(listener => listener())
  }, () => {}) // the ids stay
  return {
    now: () => now,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      if (listeners.size === 1) {
        stop = chat.people.watch(roomId, load)
        load()
      }
      return () => {
        listeners.delete(listener)
        if (!listeners.size) stop()
      }
    },
  }
}
const peopleBy = new WeakMap<ChatApi, Map<string, ReturnType<typeof createPeople>>>()
const peopleIn = (chat: ChatApi, roomId: string) => {
  const rooms = peopleBy.get(chat) ?? new Map<string, ReturnType<typeof createPeople>>()
  peopleBy.set(chat, rooms)
  const people = rooms.get(roomId) ?? createPeople(chat, roomId)
  rooms.set(roomId, people)
  return people
}
/** Those who left go by their ids. */
const usePeople = (roomId: string, ids: readonly string[]): readonly Person[] => {
  const {subscribe, now} = peopleIn(useWholeChat(), roomId)
  const known = useSyncExternalStore(subscribe, now)
  return ids.map(id => known.get(id) ?? asStranger(id))
}

/** `at` is when they had read it at the latest. */
interface Read extends Seen {
  /** That's when they read this one, and nothing after it. Of whoever reacts here nobody can tell: the time can be that of a reaction. */
  isExact: boolean
}
/** Whoever has read a message, from what's known of it and those after it. `messages` are those of its conversation. */
export const whoRead = (message: Message, messages: readonly Message[], personId: string | null): readonly Read[] => {
  const hasReacted = (person: string) => messages.some(({reactions}) => reactions.some(({by}) => by.includes(person)))
  if (message.read === null || personId === null) return message.seenBy.map(({id, at}) => ({id, at, isExact: !hasReacted(id)}))
  if (!message.read) return []
  const sign = messages.slice(messages.findIndex(({id}) => id === message.id)).find(({senderId, kind, seenBy}) => (senderId === personId && kind !== 'm.notice') || seenBy.some(({id}) => id === personId))
  const seen = sign?.seenBy.find(({id}) => id === personId)
  return [{id: personId, at: seen ? seen.at : sign?.sentAt ?? null, isExact: sign?.id === message.id && !hasReacted(personId)}]
}

const At = ({at, isExact}: Read) => at !== null && <span className="role"><Day at={at} />, {formatTime(at)}{!isExact && ' at the latest'}</span>
/** `chat` is the conversation's, which is a thread's in there. */
const WhoRead = ({message: opened, chat, open, close}: {message: Message; chat: ChatApi; open: (href: string) => void; close: () => void}) => {
  const {roomId, threadId} = opened
  const personId = useChatData(all => all.room(roomId)?.personId ?? null, [roomId])
  const messages = useChatData(() => chat.messages(roomId), [chat, roomId])
  const message = messages.find(({id}) => id === opened.id) ?? opened
  const now = whoRead(message, messages, personId)
  // Whoever has read on since has still read this one.
  const [before, setBefore] = useState(now)
  const read = [...now, ...before.filter(({id}) => !now.some(one => one.id === id))]
  if (read.length > before.length) setBefore(read)
  const people = usePeople(roomId, read.map(({id}) => id))
  if (message.read === false) return <p className="quiet pad">The server has it. It isn’t known whether it was read: some people keep that to themselves.</p>
  return (
    <>
      <div className="sheet-heading" aria-hidden>Seen by</div>
      <ul className="people">
        {read.map((one, i) => (
          <PersonRow key={one.id} person={people[i]} onPick={() => {
            close()
            open(personHref(roomId, one.id, threadId))
          }}><At {...one} /></PersonRow>
        ))}
      </ul>
    </>
  )
}

const Faces = ({message}: {message: Message}) => {
  const {roomId, seenBy} = message
  const people = usePeople(roomId, seenBy.map(({id}) => id))
  const show = useAction('message', WHO_READ, usePlaceOf(message))
  const more = people.length - MOST_FACES
  const [first, rest] = more > 1 ? [people.slice(0, MOST_FACES), more] : [people, 0]
  const words = `Seen by ${first.map(({name}) => plainName(name)).join(', ')}${rest ? ` and ${rest} more` : ''}`
  return (
    <button className="seen" aria-label={words} title={words} disabled={!show} onClick={() => void show?.()}>
      {first.map(({id, name, picture}) => <Picture key={id} id={id} name={name} picture={picture} shape="person" />)}
      {rest > 0 && <span>+{rest}</span>}
    </button>
  )
}
/** In a chat with one person, check marks say it. */
const InGroup = ({message}: {message: Message}) => useChatData(chat => chat.room(message.roomId)?.personId === null, [message.roomId]) && <Faces message={message} />
const SeenBy = ({message}: {message: Message}) => message.seenBy.length > 0 && <InGroup message={message} />

export const seenFeature = [
  messageExtrasFacet.of({id: 'seen-by', place: 'below', Component: SeenBy}),
  messageMarksFacet.of({id: 'read', mark: ({read, isChanging}) => (read === null || isChanging ? null : sentMark(read)), action: WHO_READ}),
  // Not in the menu: the marks and the faces lead there.
  actionsFacet.of({
    about: 'message', id: WHO_READ, label: 'Who has read it', notIn: ['menu', 'shortcuts', 'jump'], applies: ({message: {read, seenBy}}) => read !== null || seenBy.length > 0,
    run: ({message, chat, open, show}) => show({label: message.read === false ? 'Sent' : 'Seen by', Component: ({close}) => <WhoRead message={message} chat={chat} open={open} close={close} />}),
  }),
]
