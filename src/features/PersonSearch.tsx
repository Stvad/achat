import {useEffect, useState, type ReactNode} from 'react'
import {useChat, useChatData} from '@/app/context'
import {Picture} from '@/app/Picture'
import {plainName} from '@/app/TrustSign'
import type {Person} from '@/chat/api'
import {nobodyAt} from '@/chat/words'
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

interface Arrived {
  person: Person
  /** What the server found them for. Then you may not know them. */
  for?: string
  nth: number
}
/** Whether that's their address, or its first part, before the server. Several servers can have one. */
const isExactly = (word: string, {id}: Person) => [id, id.slice(1, id.indexOf(':'))].some(each => each.toLowerCase() === word.replace(/^@(?!.*:)/, '').toLowerCase())
/** Those you know first, because anyone can take any name, and then whose address was typed. */
const inOrder = (people: readonly Arrived[], word: string) => {
  const place = (one: Arrived) => (one.for === undefined ? 0 : 2) + (isExactly(word, one.person) ? 0 : 1)
  return people.toSorted((a, b) => place(a) - place(b) || a.nth - b.nth)
}

interface PersonSearchProps {
  /** What was typed goes once that has worked, and stays for another try until then. */
  onPick: (person: Person) => void | Promise<boolean>
  exclude?: readonly string[]
  disabled?: boolean
  /** Shown between the text box and the people until someone types. */
  children?: ReactNode
}

/** Finds people by name or Matrix id: those you share conversations with at once, others from the server. */
export const PersonSearch = ({onPick, exclude = [], disabled, children}: PersonSearchProps) => {
  const chat = useChat()
  const [text, setText] = useState('')
  const [answer, setAnswer] = useState<{for: string; failed?: string}>({for: ''})
  /** Those who arrive go to the end, so that nobody moves to where somebody else was a moment ago: a tap can start a
   *  chat at once. Only typing puts them in order anew. */
  const [arrived, setArrived] = useState<readonly Arrived[]>([])
  const isReady = useChatData(c => c.ready(), [])
  useEffect(() => {
    if (!isReady) return
    let gone = false
    const add = (people: readonly Person[]) => !gone && setArrived(now => [...now, ...people.map((person, i) => ({person, nth: now.length + i}))])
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
      const people = personId ? chat.people.lookUp(personId).then(person => (person ? [person] : [])) : chat.people.find(wanted)
      people.then(found => {
        if (outdated) return
        setArrived(now => [...now, ...inOrder(found.map((person, i) => ({person, for: wanted, nth: now.length + i})), personId ?? wanted)])
        setAnswer({for: wanted})
      }, (e: Error) => !outdated && setAnswer({for: wanted, failed: e.message}))
    }, TYPING_MS)
    return () => {
      outdated = true
      clearTimeout(timer)
    }
  }, [chat, asks, personId, wanted])
  const matches = ({name, id}: Person) => `${name} ${id}`.toLowerCase().includes((personId ?? wanted).toLowerCase())
  /** Without a word, only people you know. */
  const fitting = arrived.filter(({person, for: text}) => (wanted ? text === wanted || matches(person) : text === undefined)).map(({person}) => person)
  const offered = [...new Map(fitting.map(person => [person.id, person])).values()].filter(({id}) => !exclude.includes(id))
  const pick = async (person: Person) => {
    if (await onPick(person) !== false) setText(now => (now === text ? '' : now))
  }
  const isAnswered = asks && answer.for === wanted
  /** An address that was typed, with nobody offered for it. */
  const missing = isAnswered && personId && !offered.some(({id}) => id === personId) ? personId : null
  const isIn = missing !== null && exclude.includes(missing)
  /** It can't be known whether they exist, so they can be tried. */
  const unsure = missing !== null && !isIn && answer.failed ? {id: missing, name: missing, me: false, picture: null} : null
  return (
    <>
      {/* Enter would send the form this may be in, before anyone is chosen. */}
      <input className="search" type="search" placeholder="Search by name, @id or link" aria-label="Find a person" autoCapitalize="off" autoCorrect="off" spellCheck={false}
        value={text} onChange={({target: {value}}) => {
          setText(value)
          const word = value.trim()
          const typed = chat.joining.addressIn(word)
          setArrived(now => inOrder(now, typed?.kind === 'person' ? typed.id : word))
        }} onKeyDown={e => e.key === 'Enter' && e.preventDefault()} />
      {!wanted && children}
      <ul className="people whole-ids">
        {offered.map(person => <PersonRow key={person.id} person={person} disabled={disabled} onPick={() => void pick(person)} />)}
      </ul>
      {asks && answer.for !== wanted && <p className="quiet pad">Searching…</p>}
      {missing && <p className="pad about-address">{isIn ? `${missing} is already added.` : answer.failed ?? nobodyAt(missing)}</p>}
      {unsure && <ul className="people whole-ids"><PersonRow person={unsure} disabled={disabled} onPick={() => void pick(unsure)} /></ul>}
      {isAnswered && !personId && !offered.length && (
        <p className="quiet pad">{answer.failed ? 'The server couldn’t be asked.' : 'Nobody found.'} You can also enter a full Matrix id, such as @name:matrix.org.</p>
      )}
    </>
  )
}
