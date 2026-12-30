import {useEffect, useState} from 'react'
import {useAction, usePlaceOf} from '@/app/actions'
import {useChat, useChatData} from '@/app/context'
import {formatDay, formatTime} from '@/app/dates'
import {actionsFacet, messageExtrasFacet, messageMarksFacet} from '@/app/extensionPoints'
import {Picture} from '@/app/Picture'
import {personHref} from '@/app/route'
import {sentMark} from '@/app/sentMark'
import {useToday} from '@/app/When'
import type {ChatApi, Message, Person} from '@/chat/api'
import {PersonRow} from '../PersonSearch'

/** The others are a number. */
const MOST_FACES = 5
const WHO_READ = 'who-read'

const asStranger = (id: string): Person => ({id, name: id, me: false, picture: null})
/** Those who left go by their ids. */
const usePeople = (roomId: string): ((id: string) => Person) => {
  const chat = useChat()
  const [known, setKnown] = useState<ReadonlyMap<string, Person>>(new Map())
  useEffect(() => {
    let gone = false
    chat.people.inRoom(roomId).then(people => { if (!gone) setKnown(new Map(people.map(person => [person.id, person]))) }, () => {}) // the ids stay
    return () => { gone = true }
  }, [chat, roomId])
  return id => known.get(id) ?? asStranger(id)
}

interface Read {
  id: string
  /** When they had read it at the latest. */
  at: number | null
  /** That's when they read this one, and nothing after it. */
  isExact: boolean
}
/** Whoever has read a message, from what's known of it and those after it. `messages` are those of its conversation. */
export const whoRead = (message: Message, messages: readonly Message[], personId: string | null): readonly Read[] => {
  if (message.read === null || personId === null) return message.seenBy.map(({id, at}) => ({id, at, isExact: true}))
  if (!message.read) return []
  const here = message.seenBy.find(({id}) => id === personId)
  if (here) return [{...here, isExact: true}]
  const after = messages.slice(messages.findIndex(({id}) => id === message.id) + 1)
  const next = after.find(({senderId, seenBy}) => senderId === personId || seenBy.some(({id}) => id === personId))
  return [{id: personId, at: next?.seenBy.find(({id}) => id === personId)?.at ?? (next?.senderId === personId ? next.sentAt : null), isExact: false}]
}

const At = ({at, isExact}: Read) => {
  const today = useToday()
  return at === null ? null : <span className="role">{isExact ? '' : 'by '}{formatDay(at, today)}, {formatTime(at)}</span>
}
/** `chat` is the conversation's, which is a thread's in there. */
const WhoRead = ({message, chat, open, close}: {message: Message; chat: ChatApi; open: (href: string) => void; close: () => void}) => {
  const {roomId, id: messageId, threadId} = message
  const personId = useChatData(all => all.room(roomId)?.personId ?? null, [roomId])
  const personOf = usePeople(roomId)
  const messages = chat.messages(roomId)
  const read = whoRead(messages.find(({id}) => id === messageId) ?? message, messages, personId)
  if (!read.length) return <p className="quiet pad">The server has it. It isn’t known whether it was read: some people keep that to themselves.</p>
  return (
    <>
      <div className="sheet-heading" aria-hidden>Seen by</div>
      <ul className="people">
        {read.map(one => (
          <PersonRow key={one.id} person={personOf(one.id)} onPick={() => {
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
  const personOf = usePeople(roomId)
  const show = useAction('message', WHO_READ, usePlaceOf(message))
  const people = seenBy.map(({id}) => personOf(id))
  const more = people.length - MOST_FACES
  const [first, rest] = more > 1 ? [people.slice(0, MOST_FACES), more] : [people, 0]
  const words = `Seen by ${first.map(({name}) => name).join(', ')}${rest ? ` and ${rest} more` : ''}`
  return (
    <button className="seen" aria-label={words} title={words} disabled={!show} onClick={() => void show?.()}>
      {first.map(({id, name, picture}) => <Picture key={id} id={id} name={name} picture={picture} shape="person" />)}
      {rest > 0 && <span>+{rest}</span>}
    </button>
  )
}
/** In a chat with one person, check marks say it. */
const SeenBy = ({message}: {message: Message}) => {
  const isGroup = useChatData(chat => chat.room(message.roomId)?.personId === null, [message.roomId])
  return isGroup && message.seenBy.length > 0 && <Faces message={message} />
}

export const seenFeature = [
  messageExtrasFacet.of({id: 'seen-by', place: 'below', Component: SeenBy}),
  messageMarksFacet.of({id: 'read', mark: ({read, isChanging}) => (read === null || isChanging ? null : sentMark(read)), action: WHO_READ}),
  // Not in the menu: the marks and the faces lead there.
  actionsFacet.of({
    about: 'message', id: WHO_READ, label: 'Who has read it', notIn: ['menu', 'shortcuts', 'jump'], applies: ({message: {read, seenBy}}) => read !== null || seenBy.length > 0,
    run: ({message, chat, open, show}) => show({label: message.read === false ? 'Sent' : 'Seen by', Component: ({close}) => <WhoRead message={message} chat={chat} open={open} close={close} />}),
  }),
]
