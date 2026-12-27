import {useCallback, useEffect, useState} from 'react'
import {useChat, useChatData, useKept} from '@/app/context'
import {Picture} from '@/app/Picture'
import {RoomPicker} from '@/app/RoomPicker'
import {goInstead, roomHref, roomListHref, routeBefore, screenHref} from '@/app/route'
import type {ChatApi, Space, SpaceRoom} from '@/chat/api'
import {Edit, Invite, isChanged, type Details} from '../people'
import {useAttempt} from '../useAttempt'
import {Problem} from './Problem'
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

const aboutRoom = ({people, access, space}: SpaceRoom): string =>
  [space ? 'A space' : people !== null && `${people} ${people === 1 ? 'person' : 'people'}`, access === 'maybe' && 'you may need an invitation'].filter(Boolean).join(' · ')

/** What the server says, and why it doesn't. Kept while it's asked again. */
const useAsked = <T,>(ask: () => Promise<T>): {found: T | null; failed: string; again: () => Promise<void>} => {
  const [answer, setAnswer] = useState<{found: T | null; failed: string}>({found: null, failed: ''})
  const again = useCallback(() => ask().then(found => setAnswer({found, failed: ''}), (e: Error) => setAnswer(({found}) => ({found, failed: e.message}))), [ask])
  useEffect(() => void again(), [again])
  return {...answer, again}
}

const Rooms = ({space, mayChange}: {space: Space; mayChange: boolean}) => {
  const chat = useChat()
  const {id} = space
  const listed = [...space.roomIds].join()
  const {found: rooms, failed, again} = useAsked(useCallback(() => chat.spaces.roomsIn(id), [chat, id, listed])) // eslint-disable-line react-hooks/exhaustive-deps
  const {busy, error, attempt} = useAttempt()
  const go = (room: SpaceRoom) => attempt(async () => {
    const here = location.hash
    const there = await enter(room, chat)
    if (location.hash === here) location.hash = there
  })
  const remove = (room: SpaceRoom) => attempt(async () => {
    await takeOut(room, space, chat)
    await again()
  })
  return (
    <section aria-label="Rooms">
      <h3>Rooms</h3>
      <Problem text={error} />
      <ul className="people space-rooms">
        {mayChange && <li><a className="person-row" href={screenHref(ADD_ROOM, id)}><span className="picture group" data-hue="3" aria-hidden="true">+</span><span className="name">Add a room</span></a></li>}
        {rooms?.map(room => (
          <li key={room.id}>
            <button className="person-row" disabled={busy} onClick={() => void go(room)}>
              <Picture id={room.id} name={room.name} picture={room.picture} shape="group" />
              <span className="name">{room.name}</span>
              <small className="quiet">{aboutRoom(room)}</small>
              {room.access !== 'joined' && <span className="role">Join</span>}
            </button>
            {mayChange && <button className="chip" aria-label={`Take ${room.name} out of the space`} disabled={busy} onClick={() => void remove(room)}>✕</button>}
          </li>
        ))}
      </ul>
      {rooms?.length === 0 && <p className="quiet pad">No rooms yet.</p>}
      {!rooms && !failed && <p className="quiet pad">Loading…</p>}
      {failed && <NotLoaded why={failed} again={again} />}
    </section>
  )
}

const NotLoaded = ({why, again}: {why: string; again: () => Promise<void>}) => (
  <div className="pad"><p className="error" role="alert">{why}</p><button className="secondary" onClick={() => void again()}>Try again</button></div>
)

const NAMED = 50
const People = ({id}: {id: string}) => {
  const chat = useChat()
  const {found, failed, again} = useAsked(useCallback(() => chat.people.inRoom(id), [chat, id]))
  const people = found?.filter(({invited}) => !invited) ?? []
  const names = people.slice(0, NAMED).map(({name, me}) => (me ? `${name} (you)` : name))
  if (people.length > NAMED) names.push(`and ${people.length - NAMED} more`)
  return (
    <section aria-label="People">
      <h3>{found ? `${people.length} in this space` : 'People'}</h3>
      <p className="pad-sides">{names.join(', ')}</p>
      {failed && <NotLoaded why={failed} again={again} />}
    </section>
  )
}

const About = ({space}: {space: Space}) => {
  const chat = useChat()
  const [details, setDetails] = useKept<Details>('room-details', space.id, isChanged)
  const {busy, error, attempt} = useAttempt()
  const {id} = space
  const {found: allowed, failed, again} = useAsked(useCallback(() => chat.spaces.allowed(id), [chat, id]))
  if (details) return <Edit room={space} isSpace details={details} onChange={setDetails} onDone={() => setDetails(null)} />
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
        {failed && <NotLoaded why="What you may change here couldn’t be loaded." again={again} />}
      </div>
      <Rooms space={space} mayChange={!!allowed?.rooms} />
      <People id={id} />
      <Problem text={error} />
      <button className="leave" disabled={busy} onClick={() => void attempt(() => leaveSpace(space, chat))}>Leave this space</button>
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
      <p className="pad quiet">Everyone in “{space.name}” sees that the room is there. A room that isn’t open to all still needs an invitation of its own.</p>
      <Problem text={error} />
      <RoomPicker onPick={roomId => void attempt(async () => {
        const [here, back] = [location.hash, screenHref(SPACE, space.id)]
        await spaces.add(space.id, roomId)
        if (location.hash !== here) return
        const before = routeBefore()
        if (before.screen === SPACE && before.argument === space.id) history.back()
        else goInstead(back)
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
      <Invite key={space.id} roomId={space.id} isSpace />
    </div>
  )
}
