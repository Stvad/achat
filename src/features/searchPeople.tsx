import {useEffect, useState} from 'react'
import {useChat, useChatData} from '@/app/context'
import {searchSectionsFacet} from '@/app/extensionPoints'
import {Picture} from '@/app/Picture'
import {roomHref} from '@/app/route'
import type {Acquaintance} from '@/chat/api'
import {openDirect} from './openDirect'
import {useAttempt} from './useAttempt'
import './PersonSearch.css'
import './searchPeople.css'

const SHOWN = 5
const ROOMS_SHOWN = 3

const Found = ({person}: {person: Acquaintance}) => {
  const chat = useChat()
  const {busy, error, attempt} = useAttempt()
  const all = useChatData(c => person.roomIds.flatMap(id => c.room(id) ?? []), [person])
  const rooms = all.filter(({personId}) => personId !== person.id)
  return (
    <li>
      <Picture id={person.id} name={person.name} picture={person.picture} shape="person" />
      <span className="name">{person.name}</span>
      <small className="quiet">{person.id}</small>
      <span className="places">
        {rooms.slice(0, ROOMS_SHOWN).map(({id, name}) => <a key={id} className="chip" href={roomHref(id)}>{name}</a>)}
        {rooms.length > ROOMS_SHOWN && <span className="quiet">and {rooms.length - ROOMS_SHOWN} more</span>}
        <button className="chip" disabled={busy} onClick={() => void attempt(() => openDirect(chat, person.id))}>{busy ? 'Opening…' : all.length > rooms.length ? 'Private chat' : 'Start a private chat'}</button>
      </span>
      {error && <p className="error" role="alert">{error}</p>}
    </li>
  )
}

/** The people you know by that name, and where you meet them: someone may be looking for what they wrote in a
 *  group, or want to write to them for the first time. */
const People = ({query}: {query: string}) => {
  const chat = useChat()
  const [met, setMet] = useState<readonly Acquaintance[]>([])
  const isReady = useChatData(c => c.ready(), [])
  useEffect(() => {
    if (!isReady) return
    let gone = false
    chat.people.met().then(people => !gone && setMet(people), e => console.warn('The people in your groups aren’t known', e))
    return () => { gone = true }
  }, [chat, isReady])
  const found = met.filter(({name}) => name.toLowerCase().includes(query.toLowerCase())).slice(0, SHOWN)
  if (!found.length) return null
  return (
    <section className="found-people" aria-label="People">
      <h3>People</h3>
      <ul className="people">{found.map(person => <Found key={person.id} person={person} />)}</ul>
    </section>
  )
}

export const searchPeopleFeature = searchSectionsFacet.of({id: 'people', Component: People})
