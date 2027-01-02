import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react'
import {useChatData, useExtensions, useStill, useWholeChat} from '@/app/context'
import {settle} from '@/app/settled'
import type {RoomExtension, RoomPerson} from '@/chat/api'
import {whom} from '../whom'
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
/** In big chats, a list of names tells nobody anything. And anybody can say that they have any version. */
const [MOST_NAMES, MOST_VERSIONS] = [20, 10]

/** Who is in the chat, without those who haven't joined. Null until that's known, or while `isWanted` isn't set. */
const usePeople = (roomId: string, isWanted: boolean): readonly RoomPerson[] | null => {
  const chat = useWholeChat()
  const [people, setPeople] = useState<readonly RoomPerson[] | null>(null)
  useEffect(() => {
    if (!isWanted) return
    let [left, asked, answered] = [false, 0, 0]
    const show = (nth: number, all: readonly RoomPerson[]) => {
      if (left || nth < answered) return
      answered = nth
      setPeople(all.filter(({invited}) => !invited))
    }
    const load = () => void chat.people.inRoom(roomId).then(show.bind(null, ++asked), error => console.warn('Who is in the room isn’t known', error))
    load()
    const stop = chat.people.watch(roomId, load)
    return () => {
      left = true
      stop()
    }
  }, [chat, roomId, isWanted])
  return people
}
/** Who has a chat's extension on, as each person's achat says of them. Of oneself it's what was decided, which the chat may not have heard yet, unless this device waits for a
 *  word about that, or for the account's list. Null while it isn't known. */
export const useWhoHas = (roomId: string, {id}: Pick<RoomExtension, 'id'>): Who | null => {
  const {own} = useExtensions()
  const said = useChatData(chat => chat.whoHas.in(roomId), [roomId])
  const people = usePeople(roomId, said !== null)
  const here = own.ofRooms.inUse().get(roomId)
  const [isUnsure, mine] = [here === null || (!here?.has(id) && !own.isFollowing()), here?.get(id) ?? null]
  return useStill(useMemo(() => {
    if (!said || !people) return null
    const versionOf = ({id: personId, me}: RoomPerson) => (me && !isUnsure ? mine : said.get(personId)?.get(id) ?? null)
    const isKnown = ({id: personId, me}: RoomPerson) => (me && !isUnsure) || said.has(personId)
    const others = people.filter(person => versionOf(person) === null)
    return {
      people, on: Map.groupBy(people.filter(person => versionOf(person) !== null), person => versionOf(person)!),
      off: others.filter(isKnown), unknown: others.filter(person => !isKnown(person)),
    }
  }, [said, people, isUnsure, mine, id]))
}

/** What to call somebody, with the id where that isn't all of the name that the chat shows: another one could be left with the same. */
const calledIn = (person: RoomPerson) => {
  const {name, id} = whom(person)
  return id !== undefined && name !== person.name ? `${name} (${id})` : name
}
/** Each apart, because a name can look like several, or like the rest of a sentence. */
const Names = ({people}: {people: readonly RoomPerson[]}) => {
  const all = people.toSorted((one, other) => Number(other.me) - Number(one.me))
  const more = all.length - MOST_NAMES
  return (
    <ul className="names">
      {all.slice(0, more > 1 ? MOST_NAMES : Infinity).map(person => <li key={person.id}>{person.me ? 'You' : <Theirs text={calledIn(person)} />}</li>)}
      {more > 1 && <li className="more">and {more} others</li>}
    </ul>
  )
}

const inNumbers = ({people, on, unknown}: Who): string => {
  const [n, all] = [[...on.values()].flat().length, people.length]
  if (!n) return unknown.length ? 'Nobody here has it on, as far as achat knows.' : 'Nobody here has it on.'
  return n === all ? `On for all ${all} people here.` : `On for ${unknown.length ? 'at least ' : ''}${n} of ${all} people here.`
}

const List = ({roomId, extension, who: {on, off, unknown}}: {roomId: string; extension: RoomExtension; who: Who}) => {
  const others = [...on].filter(([eventId]) => eventId !== extension.eventId).sort(([, one], [, other]) => other.length - one.length)
  const [some, rest] = [others.slice(0, MOST_VERSIONS), others.slice(MOST_VERSIONS)]
  const sentAt = useSentAt(roomId, extension, some.map(([eventId]) => eventId))
  const at = (eventId: string) => sentAt?.get(eventId) ?? 0
  const now = on.get(extension.eventId)
  return (
    <>
      <ul className="uses-which">
        {now && <li><b>This chat’s version</b><Names people={now} /></li>}
        {some.toSorted(([one], [other]) => at(other) - at(one)).map(([eventId, people]) => {
          const moment = momentOf(at(eventId))
          return <li key={eventId}><b>{moment ? `Version from ${moment}` : 'Another version'}</b><Names people={people} /></li>
        })}
        {rest.length > 0 && <li><b>Other versions</b><Names people={rest.flatMap(([, people]) => people)} /></li>}
        {off.length > 0 && <li><b>Not on</b><Names people={off} /></li>}
        {unknown.length > 0 && <li><b>Not known</b><Names people={unknown} /><small>Their achat hasn’t said. They may not have turned one on here, or use another app.</small></li>}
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
