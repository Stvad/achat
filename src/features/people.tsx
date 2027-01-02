import {useEffect, useState, useSyncExternalStore} from 'react'
import {menuOf, useAction, useActions, usePlaceIn} from '@/app/actions'
import {ActionSheet} from '@/app/ActionSheet'
import {ask} from '@/app/ask'
import {useChat, useChatData, useFacet, useKept, useStill} from '@/app/context'
import {actionsFacet, panelsFacet, type Subjects} from '@/app/extensionPoints'
import {RoomPicture} from '@/app/Picture'
import {panelHref, roomHref, roomListHref} from '@/app/route'
import {useOpened} from '@/app/Sheet'
import {plainName, TrustSign} from '@/app/TrustSign'
import type {ChatApi, NotifyMode, Person, RoomPerson, RoomSummary} from '@/chat/api'
import {InviteQuestion} from './InviteQuestion'
import {onPlainClick} from './onPlainClick'
import {openDirect} from './openDirect'
import {PersonRow, PersonSearch} from './PersonSearch'
import {placeWord} from './placeWord'
import {roomPicturesOf, type Chosen} from './roomPicture'
import {useAttempt} from './useAttempt'
import {whom} from './whom'
import './people.css'

type Allowed = Subjects['person']['allowed']

/** Whether others stay behind in a group where nobody could change roles any more, or give anyone the right to. */
const wouldBeWithoutAdmin = async (room: RoomSummary, chat: ChatApi): Promise<boolean> => {
  if (room.direct) return false
  const [people, powers] = await Promise.all([chat.people.inRoom(room.id), chat.roomSettings.powers(room.id)])
  const others = people.filter(({me, invited}) => !me && !invited)
  const isAdmin = (person: RoomPerson) => powers(person).includes('roles')
  return others.length > 0 && people.some(person => person.me && isAdmin(person)) && !others.some(isAdmin)
}

const LEAVE = 'leave'
/** Leaving can't be undone in a private room, so it says what's lost. */
export const leave = async ({room, chat}: Subjects['room']) => {
  let isLastAdmin = false
  const question = async () => {
    isLastAdmin = await wouldBeWithoutAdmin(room, chat).catch(() => isLastAdmin) // without a connection, what was known before
    const isOpen = !room.direct && chat.roomSettings.isOpenToAll(room.id)
    const wayBack = isOpen ? 'It’s open to all, so you can come back.' : isOpen === null ? 'To come back you may need a new invitation.' : 'You’ll need a new invitation to come back.'
    const warning = isLastAdmin && 'You’re the only one here who can give people roles, and after you leave nobody can, for good. To avoid that, make someone else an admin first.'
    return room.direct
      ? {title: `Remove the chat “${room.name}”?`, about: [warning, 'You leave it, so you won’t get what’s written there any more, and may not be able to read it again.', 'Whoever else is in it keeps it, and sees that you left.'], yes: 'Remove chat', isForGood: true}
      : {title: `Leave “${room.name}”?`, about: [warning, `${wayBack} You may not be able to read its history again.`], yes: 'Leave', isForGood: true}
  }
  if (!(await ask(question))) return
  await chat.joining.leave(room.id)
  if (location.hash.startsWith(roomHref(room.id))) location.hash = roomListHref
}

const NOTIFY: {mode: NotifyMode; label: string}[] = [{mode: 'all', label: 'All'}, {mode: 'mentions', label: 'Mentions'}, {mode: 'none', label: 'None'}]

const Notifications = ({room}: {room: RoomSummary}) => {
  const chat = useChat()
  const [error, setError] = useState('')
  return (
    <fieldset className="notify">
      <legend>Notifications</legend>
      <div className="segments">
        {NOTIFY.map(({mode, label}) => (
          <label key={mode}><input type="radio" name="notify" checked={room.notify === mode} onChange={() => {
            setError('')
            chat.marks.notify(room.id, mode).catch((e: Error) => setError(e.message))
          }} />{label}</label>
        ))}
      </div>
      {room.notify === 'mentions' && room.encrypted && (
        <p className="quiet">The list of chats shows mentions. Your phone isn’t told about them yet, because the server can’t see them in encrypted messages.</p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </fieldset>
  )
}

/** Only what was changed. Someone else may change the rest before this is saved. */
interface Details {
  name?: string
  topic?: string
}
const isChanged = ({name, topic}: Details) => typeof name === 'string' || typeof topic === 'string'

interface Editing {
  details: Details
  onChange: (details: Details) => void
  chosen: Chosen | null
  onChoose: (picture: File | null) => void
  onDone: () => void
}
/** What isn't saved yet about a room or a space, or null while its form is closed. */
export const useEditing = (roomId: string): {editing: Editing | null; edit: () => void} => {
  const [details, setDetails] = useKept<Details>('room-details', roomId, isChanged)
  const pictures = roomPicturesOf(useChat())
  const chosen = useSyncExternalStore(pictures.subscribe, () => pictures.of(roomId))
  return {
    edit: () => setDetails({}),
    editing: details || chosen ? {
      details: details ?? {}, onChange: setDetails, chosen,
      onChoose: picture => {
        setDetails(details ?? {}) // or the form closes with the picture that opened it
        pictures.choose(roomId, picture)
      },
      onDone: () => {
        setDetails(null)
        pictures.choose(roomId, null)
      },
    } : null,
  }
}

/** For a space too, which is a room to the server. */
export const Edit = ({room, isSpace = false, isDirect = false, details, onChange, chosen, onChoose, onDone}: Editing & {isSpace?: boolean; isDirect?: boolean; room: Pick<RoomSummary, 'id' | 'name' | 'topic' | 'picture'>}) => {
  const chat = useChat()
  const {name = room.name, topic = room.topic} = details
  const [removes, setRemoves] = useState(false)
  const {busy, error, attempt} = useAttempt()
  const save = () => attempt(async () => {
    if (name.trim() !== room.name) await chat.roomSettings.rename(room.id, name.trim())
    if (topic.trim() !== room.topic) await chat.roomSettings.setTopic(room.id, topic.trim())
    if (chosen || removes) await chat.roomSettings.setPicture(room.id, chosen?.file ?? null)
    onDone()
  })
  return (
    <form className="edit-room" onSubmit={event => {
      event.preventDefault()
      void save()
    }}>
      <label>{isDirect ? 'Name of this chat' : 'Name'}<input required={isSpace} pattern={isSpace ? '.*\\S.*' : undefined} value={name} onChange={e => onChange({...details, name: e.target.value})} /></label>
      <label>Topic<textarea rows={2} value={topic} onChange={e => onChange({...details, topic: e.target.value})} /></label>
      <label>Picture<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" disabled={busy} onChange={e => {
        setRemoves(false)
        onChoose(e.target.files?.[0] ?? null)
      }} /></label>
      {chosen && <p className="quiet">Chosen: {chosen.file.name}</p>}
      {chosen?.unkept && <p className="error" role="alert">This picture isn’t kept on this device, which may be full. Save it before you close achat.</p>}
      {room.picture && <label className="switch"><input type="checkbox" checked={removes} disabled={busy} onChange={e => {
        setRemoves(e.target.checked)
        onChoose(null)
      }} />Remove the picture</label>}
      <p className="quiet">{isDirect && 'Others in this chat see these, too. '}The name, topic and picture aren’t encrypted{!isSpace && ', even when the messages are'}.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        <button type="button" className="secondary" onClick={onDone}>Cancel</button>
        <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  )
}

const ROLE = {admin: 'Admin', moderator: 'Moderator'}
export const standingOf = ({banned, invited, role}: RoomPerson): string | null => (banned ? 'Banned' : invited ? 'Invited' : role && ROLE[role])

const RoomPeople = ({room, people, banned, allowed, onError}: {onError: (why: string) => void; room: RoomSummary; people: readonly RoomPerson[]; banned: readonly RoomPerson[]; allowed: Allowed}) => {
  const chat = useChat()
  const actions = useActions('person')
  const invite = useAction('openRoom', 'invite', usePlaceIn(room.id))
  const {what: chosen, nth, open, close} = useOpened<RoomPerson>()
  const actionsFor = (person: RoomPerson) => {
    const at = {person, room, allowed, chat}
    return menuOf(actions, at, () => at)
  }
  const rowOf = (person: RoomPerson) => (
    <PersonRow key={person.id} person={person} onPick={() => open(person)}>
      <span className="role"><TrustSign personId={person.id} />{standingOf(person)}</span>
    </PersonRow>
  )
  // Of no use to whoever can't let them back in.
  const canReturn = banned.filter(allowed.unban)
  return (
    <section aria-label="People">
      <h3>{room.direct ? 'In' : `${people.filter(({invited}) => !invited).length} in`} this {placeWord(room)}</h3>
      <ul className="people">
        {allowed.invite && invite && <li><a className="person-row" href={panelHref(room.id, 'invite')} onClick={onPlainClick(() => void invite().catch((e: Error) => onError(e.message)))}><span className="picture person" data-hue="3" aria-hidden="true">+</span><span className="name">Add people</span></a></li>}
        {people.map(rowOf)}
      </ul>
      {canReturn.length > 0 && <><h3>Banned</h3><ul className="people" aria-label="Banned">{canReturn.map(rowOf)}</ul></>}
      {chosen && <ActionSheet key={nth} label="Person options" heading={plainName(chosen.name)} actions={actionsFor(chosen)} onClose={close} />}
    </section>
  )
}

interface Known {
  people: readonly RoomPerson[]
  banned: readonly RoomPerson[]
  allowed: Allowed
}
/** Who is in a room and what you may do there, kept up to date. Null until it's known. */
export const useRoomPeople = (roomId: string): {known: Known | null; error: string} => {
  const chat = useChat()
  const [known, setKnown] = useState<Known | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const load = () => void Promise.all([chat.people.inRoom(roomId), chat.people.banned(roomId), chat.roomSettings.allowed(roomId)])
      .then(([people, banned, allowed]) => {
        setKnown({people, banned, allowed})
        setError('')
      }, (e: Error) => setError(e.message))
    load()
    return chat.people.watch(roomId, load)
  }, [chat, roomId])
  return {known, error}
}

/** The header only warns, so this is the one place that says it of every chat. */
const whoCanRead = ({encrypted}: RoomSummary) => {
  if (encrypted === null) return 'It isn’t known yet whether this chat is encrypted.'
  return encrypted ? 'Encrypted: only the people in this chat can read what’s written here, not whoever runs the servers. A message that wasn’t encrypted says so.'
    : 'Not encrypted: whoever runs the servers can read what’s written here.'
}

const Leave = ({room, onError}: {room: RoomSummary; onError: (why: string) => void}) => {
  const at = {room, chat: useChat()}
  const leaveRoom = useAction('room', LEAVE, {at, start: () => at})
  return leaveRoom && <button className="leave" onClick={() => void leaveRoom().catch((e: Error) => onError(e.message))}>{room.direct ? 'Remove' : 'Leave'} this {placeWord(room)}</button>
}

const About = ({roomId}: {roomId: string}) => {
  // Below all of this is what leaves the room.
  const room = useStill(useChatData(c => c.room(roomId), [roomId]))
  const before = useStill(useChatData(c => c.replaced.before(roomId), [roomId]))
  const panels = useFacet(panelsFacet)
  const {known, error} = useStill(useRoomPeople(roomId))
  const [problem, setProblem] = useState('')
  const {editing, edit} = useEditing(roomId)
  if (!room) return null
  return (
    <div className="room-details">
      {editing ? <Edit room={room} isDirect={room.direct} {...editing} /> : (
        <div className="about">
          <RoomPicture room={room} size="large" />
          <h3>{room.name}</h3>
          {room.topic && <p>{room.topic}</p>}
          <p className={room.encrypted === false ? 'error' : 'quiet'}>{whoCanRead(room)}</p>
          <div className="choices">
            {panels.filter(({fromAbout}) => fromAbout).map(({id, title}) => <a key={id} className="chip" href={panelHref(roomId, id)}>{title}</a>)}
            {before && <a className="chip" href={roomHref(before)}>Older messages</a>}
            {known?.allowed.change && <button className="chip" onClick={edit}>Edit</button>}
          </div>
        </div>
      )}
      <Notifications room={room} />
      {(problem || error) && <p className="error pad" role="alert">{problem || error}</p>}
      {known ? <RoomPeople room={room} {...known} onError={setProblem} /> : !error && <p className="quiet pad">Loading…</p>}
      <Leave room={room} onError={setProblem} />
    </div>
  )
}

/** Nothing is written in a space, so there `isSpace` leaves out what newcomers can read. */
export const Invite = ({roomId, isSpace = false}: {roomId: string; isSpace?: boolean}) => {
  const chat = useChat()
  const [there, setThere] = useState<readonly string[]>([])
  const [invited, setInvited] = useState<readonly string[]>([])
  const [said, setSaid] = useState<{text: string; error?: boolean} | null>(null)
  useEffect(() => {
    const load = () => void chat.people.inRoom(roomId).then(people => setThere(people.map(({id}) => id)), e => console.warn('Who is in the room isn’t known', e))
    load()
    return chat.people.watch(roomId, load)
  }, [chat, roomId])
  const [asked, setAsked] = useState<{person: Person; done: (worked: boolean) => void} | null>(null)
  /** Whether it worked. */
  const invite = async (person: Person): Promise<boolean> => {
    setSaid({text: `Inviting ${plainName(person.name)}…`})
    setInvited(now => [...now, person.id]) // at once, so that nobody is invited twice
    try {
      await chat.people.invite(roomId, person.id)
      setSaid({text: `${plainName(person.name)} is invited.`})
      return true
    } catch (e) {
      setInvited(now => now.filter(id => id !== person.id))
      setSaid({text: (e as Error).message, error: true})
      return false
    }
  }
  return (
    <div>
      {said && <p className={said.error ? 'error pad' : 'pad'} role={said.error ? 'alert' : 'status'}>{said.text}</p>}
      <PersonSearch exclude={[...there, ...invited]} onPick={person => new Promise(done => setAsked({person, done}))} />
      {/* After “Cancel” it's never done, so what was typed stays. */}
      {asked && <InviteQuestion key={asked.person.id} roomId={roomId} isSpace={isSpace} person={asked.person} onInvite={() => void invite(asked.person).then(asked.done)} onClose={() => setAsked(null)} />}
    </div>
  )
}

/** Also for somebody who isn't in the room any more. */
export const COPY_ID = 'copy-person-id'

export const peopleFeature = [
  actionsFacet.of({about: 'openRoom', id: 'about', label: 'About the conversation', group: 'Getting around', keys: 'Mod+Shift+I', run: ({roomId, threadId, open}) => open(panelHref(roomId, 'about', undefined, threadId))}),
  panelsFacet.of({fixed: true, id: 'about', title: 'About', aboutRoom: true, beside: true, Component: About}),
  panelsFacet.of({id: 'invite', title: 'Add people', beside: true, Component: Invite}),
  actionsFacet.of({
    about: 'openRoom', id: 'invite', label: 'Add people', searchWords: 'invite',
    run: async ({roomId, threadId, chat, open}) => {
      if (!(await chat.roomSettings.allowed(roomId)).invite) throw new Error('You can’t add people here.')
      open(panelHref(roomId, 'invite', undefined, threadId))
    },
  }),
  actionsFacet.of({
    about: 'person', id: 'message', label: 'Send a message', applies: ({person}) => !person.me, run: ({person, chat}) => openDirect(chat, person.id),
  }),
  actionsFacet.of({about: 'person', id: COPY_ID, label: 'Copy Matrix id', run: ({person}) => navigator.clipboard.writeText(person.id)}),
  actionsFacet.of({
    about: 'person', id: 'remove', label: ({person, room}) => (person.invited ? 'Take back the invitation' : `Remove from this ${placeWord(room)}`), destructive: true, applies: ({person, allowed}) => allowed.remove(person),
    run: async ({person, chat, room}) => {
      const {name, id} = whom(person)
      if (!person.invited && !(await ask({title: `Remove ${name} from “${room.name}”?`, id, about: ['To come back they need a new invitation, unless it’s open to all.'], yes: 'Remove', isForGood: true}))) return
      await chat.people.remove(room.id, person.id)
    },
  }),
  actionsFacet.of({about: 'room', id: LEAVE, searchWords: 'leave delete', label: ({room}) => (room.direct ? 'Remove chat' : 'Leave'), destructive: true, applies: ({room}) => !room.invited, run: leave}),
]
