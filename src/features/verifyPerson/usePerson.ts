import {useEffect, useState} from 'react'
import {useChat, useStill} from '@/app/context'
import {plainName} from '@/app/TrustSign'
import type {Person} from '@/chat/api'

/** Someone by their id, which has to do until the rest is known. */
export const usePerson = (personId: string): Person => {
  const {people} = useChat()
  const [latest, setLatest] = useState<Person | null>(null)
  const found = useStill(latest) // a long id takes more lines than the name, and there are buttons below
  useEffect(() => {
    let left = false
    people.profile(personId).then(person => left || setLatest(person), error => console.warn('A person’s name isn’t known', error))
    return () => { left = true }
  }, [people, personId])
  const person = found?.id === personId ? found : {id: personId, name: personId, me: false, picture: null}
  return {...person, name: plainName(person.name)}
}
