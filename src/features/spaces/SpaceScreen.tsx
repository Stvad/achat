import {useCallback, useEffect, useState} from 'react'
import {useChat, useChatData, useKept} from '@/app/context'
import {Picture} from '@/app/Picture'
import {RoomPicker} from '@/app/RoomPicker'
import {goInstead, roomHref, roomListHref, screenHref} from '@/app/route'
import type {ChatApi, Person, Space, SpaceRoom} from '@/chat/api'
import {Edit, Invite, isChanged, type Details} from '../people'
import {useAttempt} from '../useAttempt'
import {ADD_ROOM, INVITE, SPACE} from './screens'
import './spaces.css'

const NOWHERE = <p className="quiet pad">You aren’t in this space, or it hasn’t loaded yet.</p>
const useSpace = (id: string | null): Space | undefined => useChatData(chat => chat.spaces.list().find(space => space.id === id), [id])

/** Leads into a room of a space, or a space within it. */
const enter = async ({id, via, space, access}: SpaceRoom, {joining}: ChatApi): Promise<string> => {
  const joined = access === 'joined' ? id : await joining.join({address: id, via: [...via]})
  return space ? screenHref(SPACE, joined) : roomHref(joined)
}
const takeOut = async (room: SpaceRoom, space: Space, {spaces}: ChatApi): Promise<void> => {
  if (confirm(`Take “${room.name}” out of “${space.name}”? The room itself stays, with everyone in it.`)) await spaces.remove(space.id, room.id)
}
const leaveSpace = async (space: Space, {joining}: ChatApi): Promise<void> => {
  if (!confirm(`Leave the space “${space.name}”? You stay in its rooms. To come back you may need a new invitation.`)) return
  await joining.leave(space.id)
  location.hash = roomListHref
}

const peopleIn = ({people, access}: SpaceRoom): string =>
  [people !== null && `${people} ${people === 1 ? 'person' : 'people'}`, access === 'maybe' && 'you may need an invitation'].filter(Boolean).join(' · ')

const About = ({space}: {space: Space}) => {
  const chat = useChat()
  const [known, setKnown] = useState<{rooms: readonly SpaceRoom[]; people: readonly Person[]; allowed: Awaited<ReturnType<ChatApi['spaces']['allowed']>>} | null>(null)
  const [details, setDetails] = useKept<Details>('room-details', space.id, isChanged)
  const {busy, error, attempt} = useAttempt()
  const {id} = space
  const load = useCallback(async () => {
    const [rooms, people, allowed] = await Promise.all([chat.spaces.roomsIn(id), chat.spaces.members(id), chat.spaces.allowed(id)])
    setKnown({rooms, people, allowed})
  }, [chat, id])
  useEffect(() => { void attempt(load) }, [load]) // eslint-disable-line react-hooks/exhaustive-deps
  const {rooms = [], people = [], allowed} = known ?? {}
  if (details) return <Edit room={space} details={details} onChange={setDetails} onDone={() => setDetails(null)} />
  return (
    <div className="room-details">
      <div className="about">
        <Picture id={id} name={space.name} picture={space.picture} shape="group" size="large" />
        <h3>{space.name}</h3>
        {space.topic && <p>{space.topic}</p>}
        <div className="choices">
          {allowed?.invite && <a className="chip" href={screenHref(INVITE, id)}>Invite</a>}
          {allowed?.change && <button className="chip" onClick={() => setDetails({})}>Edit</button>}
        </div>
      </div>
      {error && <p className="error pad" role="alert">{error}</p>}
      {!known && !error && <p className="quiet pad">Loading…</p>}
      {known && (
        <>
          <section aria-label="Rooms">
            <h3>Rooms</h3>
            <ul className="people space-rooms">
              {allowed?.rooms && <li><a className="person-row" href={screenHref(ADD_ROOM, id)}><span className="picture group" data-hue="3" aria-hidden="true">+</span><span className="name">Add a room</span></a></li>}
              {rooms.map(room => (
                <li key={room.id}>
                  <button className="person-row" disabled={busy} onClick={() => void attempt(async () => { location.hash = await enter(room, chat) })}>
                    <Picture id={room.id} name={room.name} picture={room.picture} shape="group" />
                    <span className="name">{room.name}</span>
                    <small className="quiet">{room.space ? 'A space' : peopleIn(room)}</small>
                    {room.access !== 'joined' && <span className="role">Join</span>}
                  </button>
                  {allowed?.rooms && <button className="chip" aria-label={`Take ${room.name} out of the space`} disabled={busy} onClick={() => void attempt(async () => {
                    await takeOut(room, space, chat)
                    await load()
                  })}>✕</button>}
                </li>
              ))}
            </ul>
            {!rooms.length && <p className="quiet pad">No rooms yet.</p>}
          </section>
          <section aria-label="People">
            <h3>{people.length} in this space</h3>
            <p className="pad-sides">{people.map(({name, me}) => (me ? 'You' : name)).join(', ')}</p>
          </section>
          <button className="leave" disabled={busy} onClick={() => void attempt(() => leaveSpace(space, chat))}>Leave this space</button>
        </>
      )}
    </div>
  )
}

export const SpaceScreen = ({argument}: {argument: string | null}) => {
  const space = useSpace(argument)
  return space ? <About key={space.id} space={space} /> : NOWHERE
}

export const AddRoom = ({argument}: {argument: string | null}) => {
  const {spaces} = useChat()
  const space = useSpace(argument)
  const {error, attempt} = useAttempt()
  if (!space) return NOWHERE
  return (
    <div>
      <p className="pad quiet">Everyone in “{space.name}” sees that the room is there. It doesn’t let them in: for that they still need an invitation.</p>
      {error && <p className="error pad" role="alert">{error}</p>}
      <RoomPicker onPick={roomId => void attempt(async () => {
        await spaces.add(space.id, roomId)
        goInstead(screenHref(SPACE, space.id))
      })} />
    </div>
  )
}

export const InviteToSpace = ({argument}: {argument: string | null}) => {
  const space = useSpace(argument)
  if (!space) return NOWHERE
  return (
    <div>
      <p className="pad quiet">Whoever joins “{space.name}” sees which rooms are in it. For rooms that aren’t open to all, they need an invitation of their own.</p>
      <Invite key={space.id} roomId={space.id} />
    </div>
  )
}
