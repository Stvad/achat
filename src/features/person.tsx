import {useEffect, useState} from 'react'
import {menuOf, useActions} from '@/app/actions'
import {ActionList} from '@/app/ActionSheet'
import {useChat, useChatData} from '@/app/context'
import {panelsFacet, type Subjects} from '@/app/extensionPoints'
import {Picture} from '@/app/Picture'
import {PERSON} from '@/app/route'
import {plainName, TrustSign} from '@/app/TrustSign'
import type {Person} from '@/chat/api'
import {COPY_ID, standingOf, useRoomPeople} from './people'
import './person.css'

const Heading = ({person: {id, name, picture}, standing}: {person: Person; standing: string | null}) => (
  <div className="about">
    <Picture id={id} name={name} picture={picture} shape="person" size="large" />
    <h3>{plainName(name)}<TrustSign personId={id} /></h3>
    <p className="quiet">{id}</p>
    {standing && <p>{standing}</p>}
  </div>
)

/** Somebody who wrote here and left. What can be done about people in the room mostly makes no sense for them. */
const Former = ({id, room, allowed}: {id: string} & Pick<Subjects['person'], 'room' | 'allowed'>) => {
  const chat = useChat()
  const copy = useActions('person').filter(action => action.id === COPY_ID)
  const [found, setFound] = useState<{person: Person | null; error: string} | null>(null)
  useEffect(() => {
    chat.people.former(room.id, id).then(person => setFound({person, error: ''}), (e: Error) => setFound({person: null, error: e.message}))
  }, [chat, room.id, id])
  if (!found) return <p className="quiet pad">Loading…</p>
  const {person, error} = found
  if (error) return <p className="error pad" role="alert">{error}</p>
  if (!person) return <p className="quiet pad nobody">Nobody with this id is in this conversation: {id}</p>
  const at = {person: {...person, role: null, level: 0, invited: false, banned: false}, room, allowed, chat}
  return (
    <div className="room-details person-page">
      <Heading person={person} standing="Not in this conversation any more. This is the name they had here." />
      <ActionList actions={menuOf(copy, at, () => at)} />
    </div>
  )
}

/** Someone in a conversation, by their id, with what's otherwise in their menu in the list of people. */
const PersonPage = ({roomId, argument: id}: {roomId: string; argument: string | null}) => {
  const chat = useChat()
  const room = useChatData(c => c.room(roomId), [roomId])
  const actions = useActions('person')
  const {known, error} = useRoomPeople(roomId)
  // Anyone can make a link to here, and its words would look like achat's own.
  const address = id === null ? null : chat.joining.addressIn(id)
  if (address?.kind !== 'person' || address.id !== id) return <p className="quiet pad">This link doesn’t lead to a person.</p>
  const problem = error && <p className="error pad" role="alert">{error}</p>
  if (!room || !known) return problem || <p className="quiet pad">Loading…</p>
  const person = [...known.people, ...known.banned].find(each => each.id === id)
  if (!person) return <Former key={id} id={id} room={room} allowed={known.allowed} />
  const at = {person, room, allowed: known.allowed, chat}
  return (
    <div className="room-details person-page">
      <Heading person={person} standing={person.me ? 'You' : standingOf(person)} />
      {problem}
      <ActionList actions={menuOf(actions, at, () => at)} />
    </div>
  )
}

export const personFeature = [
  panelsFacet.of({fixed: true, id: PERSON, title: 'Person', beside: true, Component: PersonPage}),
]
