import {useEffect, useState} from 'react'
import {useChat} from '@/app/context'
import {roomListButtonsFacet, screensFacet} from '@/app/extensionPoints'
import {Picture} from '@/app/Picture'
import {roomHref, screenHref} from '@/app/route'
import type {Address, Person, RoomPreview} from '@/chat/api'
import {openMessageHref} from './openMessage'
import {PersonSearch} from './PersonSearch'
import './people.css'

/** Goes on to a room, so that the back button returns to the room list and not to this screen. */
const goTo = (href: string) => location.replace(href)

const useAttempt = () => {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const attempt = async (act: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await act()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return {busy, attempt, problem: error && <p className="error pad" role="alert">{error}</p>}
}

const NewChat = () => {
  const chat = useChat()
  const {busy, attempt, problem} = useAttempt()
  return (
    <div>
      {problem}
      {busy && <p className="quiet pad">Opening…</p>}
      <PersonSearch disabled={busy} onPick={person => void attempt(async () => goTo(roomHref(await chat.joining.direct(person.id))))}>
        <ul className="people">
          <li><a className="person-row" href={screenHref('new-group')}><span className="picture group small" data-hue="3" aria-hidden="true"><GroupIcon /></span><span className="name">New group</span></a></li>
          <li><a className="person-row" href={screenHref('join')}><span className="picture group small" data-hue="4" aria-hidden="true">#</span><span className="name">Join with a link or address</span></a></li>
        </ul>
      </PersonSearch>
    </div>
  )
}

const NewGroup = () => {
  const chat = useChat()
  const {busy, attempt, problem} = useAttempt()
  const [name, setName] = useState('')
  const [people, setPeople] = useState<readonly Person[]>([])
  const [encrypted, setEncrypted] = useState(true)
  return (
    <form className="new-group" onSubmit={event => {
      event.preventDefault()
      void attempt(async () => goTo(roomHref(await chat.joining.group({name: name.trim(), people: people.map(({id}) => id), encrypted}))))
    }}>
      <label className="pad">Name<input required value={name} onChange={e => setName(e.target.value)} /></label>
      {people.length > 0 && (
        <div className="picked">
          {people.map(person => (
            <button key={person.id} type="button" className="chip" aria-label={`Leave out ${person.name}`} onClick={() => setPeople(people.filter(({id}) => id !== person.id))}>{person.name} ✕</button>
          ))}
        </div>
      )}
      <PersonSearch exclude={people.map(({id}) => id)} onPick={person => setPeople([...people, person])} />
      <div className="finish">
        <label className="switch"><input type="checkbox" checked={encrypted} onChange={e => setEncrypted(e.target.checked)} />
          <span>Encrypted{!encrypted && <small className="error"> The servers can read what’s written here. You can turn encryption on later, but never off again.</small>}</span></label>
        {problem}
        <button className="primary" disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create group'}</button>
      </div>
    </form>
  )
}

const Room = ({address}: {address: Extract<Address, {kind: 'room'}>}) => {
  const chat = useChat()
  const {busy, attempt, problem} = useAttempt()
  const [room, setRoom] = useState<RoomPreview | null>(null)
  const [hidden, setHidden] = useState(false)
  const key = JSON.stringify(address)
  useEffect(() => {
    let gone = false
    const wanted = JSON.parse(key) as typeof address
    chat.joining.look(wanted).then(found => {
      if (gone) return
      if (found.access === 'joined') goTo(wanted.messageId ? openMessageHref(found.id, wanted.messageId) : roomHref(found.id))
      else setRoom(found)
    }, () => !gone && setHidden(true)) // a room may refuse to be looked at and still let you in
    return () => void (gone = true)
  }, [chat, key])
  if (!room && !hidden) return <p className="quiet pad">Looking…</p>
  return (
    <div className="about">
      <Picture id={room?.id ?? address.address} name={room?.name ?? address.address} picture={room?.picture ?? null} shape="group" size="large" />
      <h3>{room?.name ?? address.address}</h3>
      {room?.topic && <p>{room.topic}</p>}
      <p className="quiet">{room ? [room.people !== null && `${room.people} ${room.people === 1 ? 'person' : 'people'}`, room.encrypted === false && 'not encrypted'].filter(Boolean).join(' · ') : 'The server says nothing about this room.'}</p>
      {(!room || room.access === 'maybe') && <p className="quiet">You may need an invitation to join.</p>}
      {problem}
      <button className="primary" disabled={busy} onClick={() => void attempt(async () => goTo(roomHref(await chat.joining.join(address))))}>{busy ? 'Joining…' : 'Join'}</button>
    </div>
  )
}

const Someone = ({id}: {id: string}) => {
  const chat = useChat()
  const {busy, attempt, problem} = useAttempt()
  const [person, setPerson] = useState<Person>({id, name: id, me: false, picture: null})
  useEffect(() => {
    let gone = false
    chat.people.profile(id).then(found => !gone && setPerson(found), () => {})
    return () => void (gone = true)
  }, [chat, id])
  return (
    <div className="about">
      <Picture id={id} name={person.name} picture={person.picture} shape="person" size="large" />
      <h3>{person.name}</h3>
      <p className="quiet">{id}</p>
      {problem}
      {!person.me && <button className="primary" disabled={busy} onClick={() => void attempt(async () => goTo(roomHref(await chat.joining.direct(id))))}>{busy ? 'Opening…' : 'Send a message'}</button>}
    </div>
  )
}

/** `argument` is what a link in a message points to. Without one, asks for it. */
const Join = ({argument}: {argument: string | null}) => {
  const chat = useChat()
  const [text, setText] = useState(argument ?? '')
  const address = chat.joining.addressIn(text)
  return (
    <div>
      {argument === null && <input className="search" type="search" autoFocus placeholder="#room:server or a matrix.to link" aria-label="Address or link" autoCapitalize="off" autoCorrect="off" spellCheck={false}
        value={text} onChange={e => setText(e.target.value)} />}
      {address?.kind === 'room' && <Room key={text} address={address} />}
      {address?.kind === 'person' && <Someone key={text} id={address.id} />}
      {!address && text.trim() && <p className="quiet pad">That isn’t an address achat understands.</p>}
    </div>
  )
}

const GroupIcon = () => <svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.500" /><path d="M2.500 19.500c.5-4 3-6 6.500-6s6 2 6.500 6M15.500 4.800a3.500 3.500 0 0 1 0 6.400M18 14c2 .9 3.200 2.700 3.500 5.500" /></svg>

const StartButton = () => (
  <a href={screenHref('new')} aria-label="New chat"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg></a>
)

export const startChatFeature = [
  roomListButtonsFacet.of({id: 'new', Component: StartButton}),
  screensFacet.of({id: 'new', title: 'New chat', Component: NewChat}),
  screensFacet.of({id: 'new-group', title: 'New group', Component: NewGroup}),
  screensFacet.of({id: 'join', title: 'Join', Component: Join}),
]
