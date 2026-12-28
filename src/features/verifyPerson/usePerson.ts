import {useEffect, useState} from 'react'
import {useChat, useStill} from '@/app/context'
import {plainName} from '@/app/TrustSign'
import type {Person} from '@/chat/api'

export interface LookedUp {
  /** Goes by their id until the rest is known. */
  person: Person
  isNobody: boolean
  /** Why it can't be known whether they exist. */
  unsure: string | null
}

/** Someone by their id, and whether there is anyone. */
export const useLookUp = (personId: string): LookedUp => {
  const {people} = useChat()
  const [latest, setLatest] = useState<{id: string; person: Person | null; unsure: string | null} | null>(null)
  const answer = useStill(latest) // a long id takes more lines than the name, and there are buttons below
  useEffect(() => {
    let left = false
    const say = (person: Person | null, unsure: string | null = null) => left || setLatest({id: personId, person, unsure})
    people.lookUp(personId).then(person => say(person), (error: Error) => say(null, error.message))
    return () => { left = true }
  }, [people, personId])
  const known = answer?.id === personId ? answer : null
  const person = known?.person ?? {id: personId, name: personId, me: false, picture: null}
  return {person: {...person, name: plainName(person.name)}, isNobody: known !== null && !known.person && known.unsure === null, unsure: known?.unsure ?? null}
}

export const usePerson = (personId: string): Person => useLookUp(personId).person
