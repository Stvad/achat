import {useCallback, useEffect, useState} from 'react'
import {ActionSheet, type SheetAction} from '@/app/ActionSheet'
import {useChat, useChatData, useFacet, useKept, useStayOpen} from '@/app/context'
import {panelsFacet, roomMenuFacet} from '@/app/extensionPoints'
import {RoomPicture} from '@/app/Picture'
import {panelHref, roomHref, roomListHref} from '@/app/route'
import type {ChatApi, NotifyMode, Person, RoomPerson, RoomSummary} from '@/chat/api'
import {toFile, toKept} from './keptFile'
import {PersonRow, PersonSearch} from './PersonSearch'
import {useAttempt} from './useAttempt'
import './people.css'

type Allowed = Awaited<ReturnType<ChatApi['roomSettings']['allowed']>>

/** Leaving can't be undone in a private room, so it says what's lost. */
const leave = async (room: RoomSummary, {chat}: {chat: ChatApi}) => {
  if (!confirm(`Leave “${room.name}”? You’ll need a new invitation to come back, and may not be able to read its history again.`)) return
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
        <p className="quiet">The room list shows mentions. Your phone isn’t told about them yet, because the server can’t see them in an encrypted room.</p>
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

const PICTURE = 'room-picture'
interface Chosen {
  id: number
  file: File
  /** Then it's gone once this page is left. */
  unkept?: boolean
}
/** A picture that was chosen and not saved, which is still there after achat was closed. */
const useKeptPicture = (roomId: string): [Chosen | null, (file: File | null) => void] => {
  const {drafts: {files}} = useChat()
  const [chosen, setChosen] = useState<Chosen | null>(null)
  useStayOpen(!!chosen?.unkept)
  useEffect(() => {
    let left = false
    files.all(PICTURE).then(all => {
      const found = all.findLast(({place}) => place === roomId)
      const file = toFile(found?.pieces[0])
      if (found && file && !left) setChosen(now => now ?? {id: found.id, file})
    }).catch(error => console.warn('A picture that wasn’t saved couldn’t be brought back', error))
    return () => { left = true }
  }, [files, roomId])
  return [chosen, file => {
    if (chosen) void files.drop(PICTURE, roomId, chosen.id)
    if (!file) return setChosen(null)
    const id = files.newId()
    setChosen({id, file})
    toKept(file).then(kept => files.keep(PICTURE, roomId, id, kept)).catch(() => false)
      .then(isKept => isKept || setChosen(now => (now?.id === id ? {...now, unkept: true} : now)))
  }]
}

const Edit = ({room, details, onChange, chosen, onChoose, onDone}: {room: RoomSummary; details: Details; onChange: (details: Details) => void; chosen: Chosen | null; onChoose: (picture: File | null) => void; onDone: () => void}) => {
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
      <label>Name<input value={name} onChange={e => onChange({...details, name: e.target.value})} /></label>
      <label>Topic<textarea rows={2} value={topic} onChange={e => onChange({...details, topic: e.target.value})} /></label>
      <label>Picture<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={e => {
        setRemoves(false)
        onChoose(e.target.files?.[0] ?? null)
      }} /></label>
      {chosen && <p className="quiet">Chosen: {chosen.file.name}</p>}
      {chosen?.unkept && <p className="error" role="alert">This picture isn’t kept on this device, which may be full. Save it before you leave this page.</p>}
      {room.picture && <label className="switch"><input type="checkbox" checked={removes} onChange={e => {
        setRemoves(e.target.checked)
        onChoose(null)
      }} />Remove the picture</label>}
      <p className="quiet">The name, topic and picture aren’t encrypted, even when the messages are.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        <button type="button" className="secondary" onClick={onDone}>Cancel</button>
        <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  )
}

const ROLE = {admin: 'Admin', moderator: 'Moderator'}

const RoomPeople = ({room, people, allowed, refresh}: {room: RoomSummary; people: readonly RoomPerson[]; allowed: Allowed; refresh: () => Promise<void>}) => {
  const chat = useChat()
  const [chosen, setChosen] = useState<RoomPerson | null>(null)
  const actionsFor = (person: RoomPerson): SheetAction[] => [
    ...(person.me ? [] : [{id: 'message', label: 'Send a message', run: async () => {
      const here = location.hash
      const roomId = await chat.joining.direct(person.id)
      if (location.hash === here) location.hash = roomHref(roomId)
    }}]),
    {id: 'copy', label: 'Copy Matrix id', run: () => navigator.clipboard.writeText(person.id)},
    ...(allowed.remove(person) ? [{id: 'remove', label: person.invited ? 'Take back the invitation' : 'Remove from this room', destructive: true, run: async () => {
      if (!person.invited && !confirm(`Remove ${person.name} from “${room.name}”?`)) return
      await chat.people.remove(room.id, person.id)
      await refresh()
    }}] : []),
  ]
  return (
    <section aria-label="People">
      <h3>{people.filter(({invited}) => !invited).length} in this room</h3>
      <ul className="people">
        {allowed.invite && <li><a className="person-row" href={panelHref(room.id, 'invite')}><span className="picture person" data-hue="3" aria-hidden="true">+</span><span className="name">Add people</span></a></li>}
        {people.map(person => (
          <PersonRow key={person.id} person={person} onPick={() => setChosen(person)}>
            <span className="role">{person.invited ? 'Invited' : person.role && ROLE[person.role]}</span>
          </PersonRow>
        ))}
      </ul>
      {chosen && <ActionSheet label="Person options" heading={chosen.name} actions={actionsFor(chosen)} onClose={() => setChosen(null)} />}
    </section>
  )
}

const About = ({roomId}: {roomId: string}) => {
  const chat = useChat()
  const room = useChatData(c => c.room(roomId), [roomId])
  const panels = useFacet(panelsFacet)
  const [loaded, setLoaded] = useState<{people: readonly RoomPerson[]; allowed: Allowed} | null>(null)
  const [error, setError] = useState('')
  /** Null while the form is closed. */
  const [details, setDetails] = useKept<Details>('room-details', roomId, isChanged)
  const [chosen, choose] = useKeptPicture(roomId)
  const refresh = useCallback(async () => {
    const [people, allowed] = await Promise.all([chat.people.inRoom(roomId), chat.roomSettings.allowed(roomId)])
    setLoaded({people, allowed})
  }, [chat, roomId])
  useEffect(() => {
    const load = () => void refresh().catch((e: Error) => setError(e.message))
    load()
    return chat.people.watch(roomId, load)
  }, [chat, roomId, refresh])
  if (!room) return null
  return (
    <div className="room-details">
      {details || chosen ? (
        <Edit room={room} details={details ?? {}} onChange={setDetails} chosen={chosen} onChoose={choose} onDone={() => {
          setDetails(null)
          choose(null)
        }} />
      ) : (
        <div className="about">
          <RoomPicture room={room} size="large" />
          <h3>{room.name}</h3>
          {room.topic && <p>{room.topic}</p>}
          {room.encrypted !== null && <p className="quiet">{room.encrypted ? 'Messages are end-to-end encrypted.' : 'Not encrypted: the servers can read what’s written here.'}</p>}
          <div className="choices">
            {panels.filter(({fromAbout}) => fromAbout).map(({id, title}) => <a key={id} className="chip" href={panelHref(roomId, id)}>{title}</a>)}
            {loaded?.allowed.change && <button className="chip" onClick={() => setDetails({})}>Edit</button>}
          </div>
        </div>
      )}
      <Notifications room={room} />
      {error && <p className="error pad" role="alert">{error}</p>}
      {loaded ? <RoomPeople room={room} {...loaded} refresh={refresh} /> : !error && <p className="quiet pad">Loading…</p>}
      <button className="leave" onClick={() => void leave(room, {chat}).catch((e: Error) => setError(e.message))}>Leave this room</button>
    </div>
  )
}

const Invite = ({roomId}: {roomId: string}) => {
  const chat = useChat()
  const [there, setThere] = useState<readonly string[]>([])
  const [said, setSaid] = useState<{text: string; error?: boolean} | null>(null)
  useEffect(() => {
    chat.people.inRoom(roomId).then(people => setThere(people.map(({id}) => id)), e => console.warn('Who is in the room isn’t known', e))
  }, [chat, roomId])
  const invite = async (person: Person) => {
    // Can't be taken back, so it's asked with the name in view. Unknown counts as yes.
    const readsHistory = await chat.roomSettings.newcomersReadHistory(roomId).catch(() => true)
    if (!confirm(`Invite ${person.name} (${person.id})?${readsHistory ? ' They can also read what was written here before.' : ''}`)) return
    setSaid({text: `Inviting ${person.name}…`})
    await chat.people.invite(roomId, person.id)
    setThere(now => [...now, person.id])
    setSaid({text: `${person.name} is invited.`})
  }
  return (
    <div>
      {said && <p className={said.error ? 'error pad' : 'pad'} role={said.error ? 'alert' : 'status'}>{said.text}</p>}
      <PersonSearch exclude={there} onPick={person => void invite(person).catch((e: Error) => setSaid({text: e.message, error: true}))} />
    </div>
  )
}

export const peopleFeature = [
  panelsFacet.of({id: 'about', title: 'About', aboutRoom: true, Component: About}),
  panelsFacet.of({id: 'invite', title: 'Add people', Component: Invite}),
  roomMenuFacet.of({id: 'leave', label: () => 'Leave', destructive: true, applies: room => !room.invited, run: leave}),
]
