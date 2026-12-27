import {menuOf, useActions} from '@/app/actions'
import {ActionList} from '@/app/ActionSheet'
import {useChat, useChatData} from '@/app/context'
import {panelsFacet} from '@/app/extensionPoints'
import {Picture} from '@/app/Picture'
import {PERSON} from '@/app/route'
import {plainName, TrustSign} from '@/app/TrustSign'
import {standingOf, useRoomPeople} from './people'
import './person.css'

/** Someone in a conversation, by their id, with what's otherwise in their menu in the list of people. */
const Person = ({roomId, argument: id}: {roomId: string; argument: string | null}) => {
  const chat = useChat()
  const room = useChatData(c => c.room(roomId), [roomId])
  const actions = useActions('person')
  const {known, error} = useRoomPeople(roomId)
  const problem = error && <p className="error pad" role="alert">{error}</p>
  if (!room || !known) return problem || <p className="quiet pad">Loading…</p>
  const person = [...known.people, ...known.banned].find(each => each.id === id)
  if (!person) return <p className="quiet pad nobody">Nobody with this id is in this conversation now: {id}</p>
  const at = {person, room, allowed: known.allowed, chat}
  const {name, picture} = person
  const standing = person.me ? 'You' : standingOf(person)
  return (
    <div className="room-details person-page">
      <div className="about">
        <Picture id={person.id} name={name} picture={picture} shape="person" size="large" />
        <h3>{plainName(name)}<TrustSign personId={person.id} /></h3>
        <p className="quiet">{person.id}</p>
        {standing && <p>{standing}</p>}
      </div>
      {problem}
      <ActionList actions={menuOf(actions, at, () => at)} />
    </div>
  )
}

export const personFeature = [
  panelsFacet.of({fixed: true, id: PERSON, title: 'Person', Component: Person}),
]
