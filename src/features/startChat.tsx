import {useEffect, useMemo, useRef, useState} from 'react'
import {doesApply, runAction, useActions, useMeans} from '@/app/actions'
import {useChat, useChatData, useFacet, useKept} from '@/app/context'
import {actionsFacet, newChatRowsFacet, roomListButtonsFacet, screensFacet, type NewChatRow} from '@/app/extensionPoints'
import {Picture} from '@/app/Picture'
import {goInstead, messageHref, roomHref, roomListHref, screenHref} from '@/app/route'
import {isOnlyTouched} from '@/app/shortcuts'
import type {Person, RoomAddress, RoomPreview} from '@/chat/api'
import {nobodyAt} from '@/chat/words'
import {onPlainClick} from './onPlainClick'
import {PersonSearch} from './PersonSearch'
import {useAttempt} from './useAttempt'
import {useLookUp} from './verifyPerson/usePerson'
import './startChat.css'


/** Opens the room that `find` gives, in place of this screen, so that the back button returns to the
 *  room list. Unless the person has gone elsewhere by then. */
const useOpening = () => {
  const {busy, error, attempt} = useAttempt()
  const open = (find: () => Promise<string>, hrefOf = roomHref) => attempt(async () => {
    const here = location.hash
    const roomId = await find()
    if (location.hash === here) goInstead(hrefOf(roomId))
  })
  return {busy, error, open}
}

const Problem = ({text}: {text: string}) => text && <p className="error pad" role="alert">{text}</p>

const Start = ({id, href, Icon, hue, onError}: NewChatRow & {hue: number; onError: (why: string) => void}) => {
  const at = {chat: useChat(), roomId: null, threadId: null, rooms: []}
  const meansNow = useMeans()
  const action = useActions('app').find(each => each.id === id)
  return action && doesApply(action, at) && (
    <li><a className="person-row" href={href} onClick={onPlainClick(() => void runAction(action, {...at, ...meansNow()}).catch((e: Error) => onError(e.message)))}><span className="picture group" data-hue={hue} aria-hidden="true"><Icon /></span><span className="name">{action.label}</span></a></li>
  )
}

const NewChat = () => {
  const chat = useChat()
  const rows = useFacet(newChatRowsFacet)
  const {busy, open, error} = useOpening()
  const [problem, setProblem] = useState('')
  return (
    <div>
      <Problem text={problem || error} />
      {busy && <p className="quiet pad">Opening…</p>}
      <PersonSearch disabled={busy} onPick={person => open(() => chat.joining.direct(person.id))}>
        <ul className="people">
          {rows.map((row, i) => <Start key={row.id} {...row} hue={3 + i % 3} onError={setProblem} />)}
        </ul>
      </PersonSearch>
    </div>
  )
}

interface Group {
  name: string
  people: readonly Person[]
  encrypted: boolean
}
const NO_GROUP: Group = {name: '', people: [], encrypted: true}
const isBegun = ({name, people, encrypted}: Partial<Group>) => typeof name === 'string' && Array.isArray(people) && typeof encrypted === 'boolean' && (name.trim() !== '' || people.length > 0)

const NewGroup = () => {
  const chat = useChat()
  const {busy, open, error} = useOpening()
  const [begun, keep] = useKept('new-group', '', isBegun)
  const group = begun ?? NO_GROUP
  const {name, people, encrypted} = group
  const withWhom = !people.length ? '' : people.length === 1 ? ` with ${people[0].name}` : ` with ${people.length} people`
  const setPeople = (now: readonly Person[]) => keep({...group, people: now})
  return (
    <form className="new-group" onSubmit={event => {
      event.preventDefault()
      void open(async () => {
        const roomId = await chat.joining.group({name: name.trim(), people: people.map(({id}) => id), encrypted})
        keep(null)
        return roomId
      })
    }}>
      {/* Enter would create the group before anyone is chosen. */}
      <label className="pad">Name<input required value={name} onChange={e => keep({...group, name: e.target.value})}
        onKeyDown={e => e.key === 'Enter' && e.preventDefault()} /></label>
      <h3 className="who">Who should be in it?</h3>
      {people.length > 0 && (
        <div className="picked">
          {people.map(person => (
            <button key={person.id} type="button" className="chip" aria-label={`${person.name} is in it. Leave out`} onClick={() => setPeople(people.filter(({id}) => id !== person.id))}>✕ {person.name} <small className="quiet">{person.id}</small></button>
          ))}
        </div>
      )}
      <PersonSearch exclude={people.map(({id}) => id)} onPick={person => setPeople([...people, person])} />
      <div className="finish">
        <label className="switch"><input type="checkbox" checked={encrypted} onChange={e => keep({...group, encrypted: e.target.checked})} />
          <span>Encrypted{!encrypted && <small className="error"> The servers can read what’s written here.</small>}</span></label>
        <Problem text={error} />
        <button className="primary" disabled={busy || !name.trim()}>{busy ? 'Creating…' : `Create group${withWhom}`}</button>
      </div>
    </form>
  )
}

const Room = ({address}: {address: RoomAddress}) => {
  const chat = useChat()
  const {busy, open, error} = useOpening()
  const [room, setRoom] = useState<RoomPreview | null>(null)
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    let gone = false
    chat.joining.look(address).then(found => {
      if (gone) return
      if (found.access === 'joined') goInstead(found.space ? roomListHref : address.messageId ? messageHref(found.id, address.messageId) : roomHref(found.id))
      else setRoom(found)
    }, () => !gone && setHidden(true)) // a room may refuse to be looked at and still let you in
    return () => void (gone = true)
  }, [chat, address])
  if (!room && !hidden) return <p className="quiet pad">Looking…</p>
  return (
    <div className="about">
      <Picture id={room?.id ?? address.address} name={room?.name ?? address.address} picture={room?.picture ?? null} shape="group" size="large" />
      <h3>{room?.name ?? address.address}</h3>
      <small className="quiet">{address.address}</small>
      {room?.topic && <p>{room.topic}</p>}
      <p className="encryption">{room ? [room.people !== null && `${room.people} ${room.people === 1 ? 'person' : 'people'}`, room.encrypted === false ? 'not encrypted' : room.encrypted === null && 'may not be encrypted'].filter(Boolean).join(' · ') : 'The server says nothing about this room.'}</p>
      {(!room || room.access === 'maybe') && <p className="quiet">You may need an invitation to join.</p>}
      <Problem text={error} />
      <button className="primary" disabled={busy} onClick={() => void open(() => chat.joining.join(address), room?.space ? () => roomListHref : roomHref)}>{busy ? 'Joining…' : 'Join'}</button>
    </div>
  )
}

const Someone = ({id, onNobody}: {id: string; onNobody: () => void}) => {
  const chat = useChat()
  const {busy, open, error} = useOpening()
  const {person, unsure, ...found} = useLookUp(id)
  // The server may not know somebody any more with whom you have a chat. It isn't known at once which chats there are.
  const isStranger = useChatData(c => c.ready() && !c.rooms().some(({personId}) => personId === id), [id])
  const isNobody = found.isNobody && isStranger
  useEffect(() => { if (isNobody) onNobody() }, [isNobody, onNobody])
  if (isNobody) return <p className="pad about-address">{nobodyAt(id)}</p>
  return (
    <div className="about">
      <Picture id={id} name={person.name} picture={person.picture} shape="person" size="large" />
      <h3>{person.name}</h3>
      <p className="quiet">{id}</p>
      <Problem text={error} />
      {!person.me && <button className="primary" disabled={busy} onClick={() => void open(() => chat.joining.direct(id))}>{busy ? 'Opening…' : 'Send a message'}</button>}
      {/* It comes late, and above the button it would push that away from under a finger. */}
      {unsure && isStranger && <p>{unsure}</p>}
    </div>
  )
}

/** `argument` is what a link in a message points to. Without one, or if it leads to nobody, asks for it, and looks only when
 *  told to: every letter of a half-typed address would send servers looking for it. */
const Join = ({argument}: {argument: string | null}) => {
  const chat = useChat()
  const [asks, setAsks] = useState(argument === null)
  const box = useRef<HTMLInputElement>(null)
  // What had the focus may be gone, and what's typed then would go into the conversation. A phone would open its keyboard.
  useEffect(() => { if (asks && document.activeElement === document.body && !isOnlyTouched()) box.current!.focus() }, [asks])
  const [wanted, setWanted] = useState(argument)
  const address = useMemo(() => (wanted === null ? null : chat.joining.addressIn(wanted)), [chat, wanted])
  const [text, setText] = useState(address?.kind === 'person' ? address.id : '')
  return (
    <div>
      {asks && (
        <form className="look-up" onSubmit={event => {
          event.preventDefault()
          setWanted(text)
        }}>
          <input className="search" type="search" ref={box} autoFocus={argument === null} placeholder="#room:server or a matrix.to link" aria-label="Address or link" autoCapitalize="off" autoCorrect="off" spellCheck={false}
            value={text} onChange={e => setText(e.target.value)} />
          <button className="primary" disabled={!text.trim()}>Look</button>
        </form>
      )}
      {address?.kind === 'room' && <Room key={wanted} address={address} />}
      {address?.kind === 'person' && <Someone key={wanted} id={address.id} onNobody={() => setAsks(true)} />}
      {wanted !== null && !address && <p className="quiet pad">That isn’t an address achat understands.</p>}
    </div>
  )
}

const GroupIcon = () => <svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.500" /><path d="M2.500 19.500c.5-4 3-6 6.500-6s6 2 6.500 6M15.500 4.800a3.500 3.500 0 0 1 0 6.400M18 14c2 .9 3.200 2.700 3.500 5.500" /></svg>

const AddressIcon = () => '#'

const StartButton = () => (
  <a href={screenHref('new')} aria-label="New chat"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg></a>
)

export const startChatFeature = [
  roomListButtonsFacet.of({id: 'new', Component: StartButton}),
  actionsFacet.of({fixed: true, about: 'app', id: 'new-chat', label: 'New chat', keys: ['Mod+N', 'Mod+Shift+K'], run: ({open}) => open(screenHref('new'))}),
  actionsFacet.of({about: 'app', id: 'new-group', label: 'New group', run: ({open}) => open(screenHref('new-group'))}),
  actionsFacet.of({about: 'app', id: 'join', label: 'Join with a link or address', run: ({open}) => open(screenHref('join'))}),
  newChatRowsFacet.of({id: 'new-group', href: screenHref('new-group'), Icon: GroupIcon}),
  newChatRowsFacet.of({id: 'join', href: screenHref('join'), Icon: AddressIcon}),
  screensFacet.of({id: 'new', title: 'New chat', Component: NewChat}),
  screensFacet.of({id: 'new-group', title: 'New group', Component: NewGroup}),
  screensFacet.of({id: 'join', title: 'Join', Component: Join}),
]
