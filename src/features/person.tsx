import {menuOf, useActions} from '@/app/actions'
import {ActionList} from '@/app/ActionSheet'
import {useChat, useChatData} from '@/app/context'
import {panelsFacet} from '@/app/extensionPoints'
import {Picture} from '@/app/Picture'
import {PERSON} from '@/app/route'
import {plainName, TrustSign} from '@/app/TrustSign'
import {ROLE, useRoomPeople} from './people'
import './person.css'

/** Someone in a conversation, by their id, with what's otherwise in their menu in the list of people. */
const Person = ({roomId, argument: id, onClose}: {roomId: string; argument: string | null; onClose: () => void}) => {
  const chat = useChat()
  const room = useChatData(c => c.room(roomId), [roomId])
  const actions = useActions('person')
  const {known, error} = useRoomPeople(roomId)
  if (error) return <p className="error pad" role="alert">{error}</p>
  if (!room || !known) return <p className="quiet pad">Loading…</p>
  const person = [...known.people, ...known.banned].find(each => each.id === id)
  if (!person) return <p className="quiet pad">{id} isn’t in this conversation any more.</p>
  const at = {person, room, allowed: known.allowed, chat}
  const {name, picture, me, role, banned, invited} = person
  return (
    <div className="room-details person">
      <div className="about">
        <Picture id={person.id} name={name} picture={picture} shape="person" size="large" />
        <h3>{plainName(name)}<TrustSign personId={person.id} /></h3>
        <p className="quiet">{person.id}</p>
        {(me || banned || invited || role) && <p>{me ? 'You' : banned ? 'Banned' : invited ? 'Invited' : ROLE[role!]}</p>}
      </div>
      <ActionList actions={menuOf(actions, at, () => at)} onDone={onClose} />
    </div>
  )
}

export const personFeature = [
  panelsFacet.of({fixed: true, id: PERSON, title: 'Person', Component: Person}),
]
