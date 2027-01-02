import {useState} from 'react'
import type {Doubt} from '@/chat/api'
import {useAsk} from './ask'
import {useChat, useChatData} from './context'
import {verifyHref} from './route'
import {plainName} from './TrustSign'
import './trust.css'

export const useMayWrite = (roomId: string): boolean => useChatData(chat => chat.identities.mayWrite(roomId), [roomId])

const Changed = ({person}: {person: Doubt['person']}) => {
  const {identities} = useChat()
  const ask = useAsk()
  const [error, setError] = useState('')
  const name = plainName(person.name)
  const accept = async () => {
    if (!(await ask({title: `Go on writing, although this may not be ${name}?`, id: person.id, about: [`Someone else may have got into the account, or read along. ${name} won’t count as verified until you verify them again.`], yes: 'Write anyway', isForGood: true}))) return
    identities.acceptChange(person.id).catch((e: Error) => setError(e.message))
  }
  return (
    <aside className="doubt" role="alert">
      <b>Is this still {name}?</b>
      <p>You verified {name}, but that doesn’t hold any more. Their identity or yours may have changed. That happens when someone starts over without their recovery key. It can also mean that someone else has got into the account, or reads along. Nothing can be sent from here until you decide.</p>
      {error && <p className="error">{error}</p>}
      <span className="choices"><button className="chip" onClick={() => void accept()}>Write anyway</button><a className="chip" href={verifyHref(person.id)}>Verify again</a></span>
    </aside>
  )
}

const Unconfirmed = ({person, unconfirmed}: Doubt) => (
  <aside className="doubt" role="status">
    <p>{plainName(person.name)} is signed in on {unconfirmed.length === 1 ? 'a device' : `${unconfirmed.length} devices`} they haven’t confirmed. If {unconfirmed.length === 1 ? 'it isn’t' : 'those aren’t'} theirs, someone else reads what you write here. <a href={verifyHref(person.id)}>More</a></p>
  </aside>
)

/** What the shell says about the people here before anyone writes to them. No extension can take it away. */
export const Doubts = ({roomId}: {roomId: string}) =>
  useChatData(chat => chat.identities.doubts(roomId), [roomId]).map(doubt =>
    (doubt.trust === 'changed' ? <Changed key={doubt.person.id} person={doubt.person} /> : <Unconfirmed key={doubt.person.id} {...doubt} />))
