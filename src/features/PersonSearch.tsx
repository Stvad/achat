import {useEffect, useState, type ReactNode} from 'react'
import {useChat, useChatData} from '@/app/context'
import {Picture} from '@/app/Picture'
import {plainName} from '@/app/TrustSign'
import type {Person} from '@/chat/api'
import './PersonSearch.css'

const TYPING_MS = 300
const MIN_LETTERS = 2

/** `children` goes at the end of the row. */
export const PersonRow = ({person, onPick, disabled, children}: {person: Person; onPick: () => void; disabled?: boolean; children?: ReactNode}) => (
  <li>
    <button type="button" className="person-row" disabled={disabled} onClick={onPick}>
      <Picture id={person.id} name={person.name} picture={person.picture} shape="person" />
      <span className="name">{plainName(person.name)}{person.me && ' (you)'}</span>
      <small className="quiet">{person.id}</small>
      {children}
    </button>
  </li>
)

interface PersonSearchProps {
  onPick: (person: Person) => void
  exclude?: readonly string[]
  disabled?: boolean
  /** Shown between the text box and the people until someone types. */
  children?: ReactNode
}

/** Finds people by name or Matrix id: those you share conversations with at once, others from the server. */
export const PersonSearch = ({onPick, exclude = [], disabled, children}: PersonSearchProps) => {
  const chat = useChat()
  const [text, setText] = useState('')
  const [answer, setAnswer] = useState<{for: string; failed?: boolean}>({for: ''})
  /** In the order in which they became known, so that nobody moves to where somebody else was a moment ago: a tap
   *  can start a chat at once. `for` is there if the server found them for that text. */
  const [arrived, setArrived] = useState<readonly {person: Person; for?: string}[]>([])
  const isReady = useChatData(c => c.ready(), [])
  useEffect(() => {
    if (!isReady) return
    let gone = false
    const add = (people: readonly Person[]) => !gone && setArrived(now => [...now, ...people.map(person => ({person}))])
    chat.people.known().then(add, e => console.warn('The people you have chats with aren’t known', e))
      .then(() => chat.people.met()).then(add, e => console.warn('The people in your groups aren’t known', e))
    return () => { gone = true }
  }, [chat, isReady])
  const wanted = text.trim()
  const address = chat.joining.addressIn(wanted)
  const personId = address?.kind === 'person' ? address.id : null
  const asks = !!personId || wanted.length >= MIN_LETTERS
  useEffect(() => {
    if (!asks) return
    let outdated = false
    const timer = setTimeout(() => {
      // Someone the server doesn't know can still exist, so a full id is always offered.
      const people = personId ? chat.people.profile(personId).catch(() => ({id: personId, name: personId, me: false, picture: null})).then(person => [person])
        : chat.people.find(wanted)
      people.then(found => {
        if (outdated) return
        setArrived(now => [...now, ...found.map(person => ({person, for: wanted}))])
        setAnswer({for: wanted})
      }, () => !outdated && setAnswer({for: wanted, failed: true}))
    }, TYPING_MS)
    return () => {
      outdated = true
      clearTimeout(timer)
    }
  }, [chat, asks, personId, wanted])
  const matches = ({name, id}: Person) => `${name} ${id}`.toLowerCase().includes((personId ?? wanted).toLowerCase())
  const fitting = arrived.flatMap(({person, for: text}) => ((asks && text === wanted) || matches(person) ? [person] : []))
  const offered = [...new Map(fitting.map(person => [person.id, person])).values()].filter(({id}) => !exclude.includes(id))
  return (
    <>
      {/* Enter would send the form this may be in, before anyone is chosen. */}
      <input className="search" type="search" placeholder="Search by name, @id or link" aria-label="Find a person" autoCapitalize="off" autoCorrect="off" spellCheck={false}
        value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === 'Enter' && e.preventDefault()} />
      {!wanted && children}
      <ul className="people">
        {offered.map(person => <PersonRow key={person.id} person={person} disabled={disabled} onPick={() => {
          setText('')
          onPick(person)
        }} />)}
      </ul>
      {asks && answer.for !== wanted && <p className="quiet pad">Searching…</p>}
      {asks && answer.for === wanted && !offered.length && (
        <p className="quiet pad">{answer.failed ? 'The server couldn’t be asked.' : 'Nobody found.'} You can also enter a full Matrix id, such as @name:matrix.org.</p>
      )}
    </>
  )
}
