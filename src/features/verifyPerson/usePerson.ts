import {useEffect, useState} from 'react'
import {useChat, useStill} from '@/app/context'
import {plainName} from '@/app/TrustSign'
import type {Person} from '@/chat/api'

export interface LookedUp {
  /** Goes by their id until the rest is known. */
  person: Person
  /** `nobody` is what the server says. `unsure` is when it can't be known. */
  is: 'asked' | 'there' | 'nobody' | 'unsure'
}

/** Someone by their id, and whether there is anyone. */
export const useLookUp = (personId: string): LookedUp => {
  const {people} = useChat()
  const [latest, setLatest] = useState<{id: string; person: Person | null; is: LookedUp['is']} | null>(null)
  const answer = useStill(latest) // a long id takes more lines than the name, and there are buttons below
  useEffect(() => {
    let left = false
    people.lookUp(personId).then(person => left || setLatest({id: personId, person, is: person ? 'there' : 'nobody'}), error => {
      console.warn('A person’s name isn’t known', error)
      if (!left) setLatest({id: personId, person: null, is: 'unsure'})
    })
    return () => { left = true }
  }, [people, personId])
  const known = answer?.id === personId ? answer : null
  const person = known?.person ?? {id: personId, name: personId, me: false, picture: null}
  return {person: {...person, name: plainName(person.name)}, is: known?.is ?? 'asked'}
}

export const usePerson = (personId: string): Person => useLookUp(personId).person
