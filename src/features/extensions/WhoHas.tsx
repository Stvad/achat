import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react'
import {useChatData, useExtensions, useStill, useWholeChat} from '@/app/context'
import {settle} from '@/app/settled'
import type {RoomExtension, RoomPerson} from '@/chat/api'
import {listed} from '../listed'
import {plainly} from '../whom'
import {Theirs} from './Shown'
import {useSentAt} from './useCodes'
import {momentOf} from './versions'

interface Who {
  people: readonly RoomPerson[]
  /** Those who have it on, by the message with their version. */
  on: ReadonlyMap<string, readonly RoomPerson[]>
  /** Their achat said what they have on, and this isn't among it. */
  off: readonly RoomPerson[]
  /** Nothing is known of them. They may have it on in an achat from before it told. */
  unknown: readonly RoomPerson[]
}
/** In big chats, a list of names tells nobody anything. */
const MOST_NAMES = 20
const LONGEST_NAME = 200 // with the id, where they could be mistaken for someone else

/** Who is in the chat, without those who haven't joined. Null until that's known, or while `isWanted` isn't set. */
const usePeople = (roomId: string, isWanted: boolean): readonly RoomPerson[] | null => {
  const chat = useWholeChat()
  const [people, setPeople] = useState<readonly RoomPerson[] | null>(null)
  useEffect(() => {
    if (!isWanted) return
    let left = false
    const load = () => void chat.people.inRoom(roomId).then(all => left || setPeople(all.filter(({invited}) => !invited)), error => console.warn('Who is in the room isn’t known', error))
    load()
    const stop = chat.people.watch(roomId, load)
    return () => {
      left = true
      stop()
    }
  }, [chat, roomId, isWanted])
  return people
}
/** Who has a chat's extension on, as each person's achat says of them. Of oneself it's what was decided, which the chat may not have heard yet. Null while it isn't known. */
export const useWhoHas = (roomId: string, {id}: Pick<RoomExtension, 'id'>): Who | null => {
  const {own} = useExtensions()
  const said = useChatData(chat => chat.whoHas.in(roomId), [roomId])
  const people = usePeople(roomId, said !== null)
  const mine = own.ofRooms.inUse().get(roomId)?.get(id) ?? null
  return useStill(useMemo(() => {
    if (!said || !people) return null
    const versionOf = ({id: personId, me}: RoomPerson) => (me ? mine : said.get(personId)?.get(id) ?? null)
    const others = people.filter(person => versionOf(person) === null)
    return {
      people, on: Map.groupBy(people.filter(person => versionOf(person) !== null), person => versionOf(person)!),
      off: others.filter(({id: personId, me}) => me || said.has(personId)), unknown: others.filter(({id: personId, me}) => !me && !said.has(personId)),
    }
  }, [said, people, mine, id]))
}

export const Names = ({people}: {people: readonly RoomPerson[]}) => {
  const all = people.toSorted((one, other) => Number(other.me) - Number(one.me)).map(({me, name}) => (me ? 'you' : plainly(name, LONGEST_NAME)))
  const more = all.length - MOST_NAMES
  return <Theirs text={listed(more > 1 ? [...all.slice(0, MOST_NAMES), `${more} others`] : all)} />
}

const inNumbers = ({people, on, unknown}: Who): string => {
  const [n, all] = [[...on.values()].flat().length, people.length]
  if (!n) return unknown.length ? 'Nobody here has it on, as far as achat knows.' : 'Nobody here has it on.'
  return n === all ? `On for all ${all} people here.` : `On for ${unknown.length ? 'at least ' : ''}${n} of ${all} people here.`
}

const List = ({roomId, extension, who: {on, off, unknown}}: {roomId: string; extension: RoomExtension; who: Who}) => {
  const others = [...on.keys()].filter(eventId => eventId !== extension.eventId)
  const sentAt = useSentAt(roomId, extension, others)
  const times = new Map(others.map(eventId => [eventId, sentAt?.get(eventId) ?? undefined]))
  const now = on.get(extension.eventId)
  return (
    <>
      <ul className="uses-which">
        {now && <li><b>This chat’s version:</b> <Names people={now} /></li>}
        {others.sort((one, other) => (times.get(other) ?? 0) - (times.get(one) ?? 0)).map(eventId => {
          const moment = momentOf(times.get(eventId))
          return <li key={eventId}><b>{moment ? `Version from ${moment}:` : 'Another version:'}</b> <Names people={on.get(eventId)!} /></li>
        })}
        {off.length > 0 && <li><b>Not on:</b> <Names people={off} /></li>}
        {unknown.length > 0 && <li><b>Not known:</b> <Names people={unknown} /><small>They haven’t turned on an extension here yet, or use another app or an older achat.</small></li>}
      </ul>
      <p className="quiet">Each person’s achat tells this chat by itself. Nobody can check whether it’s true.</p>
    </>
  )
}

/** How many people in the chat have its extension on, and behind a button who, and in which version. Nothing in a chat with nobody else. */
export const WhoHas = ({roomId, extension}: {roomId: string; extension: RoomExtension}) => {
  const who = useWhoHas(roomId, extension)
  const [isOpen, setOpen] = useState(false)
  const place = useRef<HTMLDivElement>(null)
  const isShown = who !== null && who.people.length > 1
  // It comes a moment after the page, and moves what's below it.
  useLayoutEffect(() => {
    const page = isShown && place.current!.closest('.extensions')
    if (page) settle(page)
  }, [isShown])
  return isShown && (
    <div className="who-uses" ref={place}>
      <div className="where">
        <p>{inNumbers(who)}</p>
        <button className="chip" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>{isOpen ? 'Hide' : 'Who has it'}</button>
      </div>
      {isOpen && <List roomId={roomId} extension={extension} who={who} />}
    </div>
  )
}
