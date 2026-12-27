import {useEffect, useState} from 'react'
import {useChat} from '@/app/context'
import {plainName} from '@/app/TrustSign'
import type {Person} from '@/chat/api'

/** Someone by their id, which has to do until the rest is known. */
export const usePerson = (personId: string): Person => {
  const {people} = useChat()
  const [found, setFound] = useState<Person | null>(null)
  useEffect(() => {
    let left = false
    people.profile(personId).then(person => left || setFound(person), error => console.warn('A person’s name isn’t known', error))
    return () => { left = true }
  }, [people, personId])
  const person = found?.id === personId ? found : {id: personId, name: personId, me: false, picture: null}
  return {...person, name: plainName(person.name)}
}
