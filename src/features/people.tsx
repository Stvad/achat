import {useEffect, useState} from 'react'
import {useChat} from '@/app/context'
import {panelsFacet, roomActionsFacet} from '@/app/extensionPoints'
import {panelHref} from '@/app/route'
import type {Person} from '@/chat/api'

const OpenPeople = ({roomId}: {roomId: string}) => <a className="chip" href={panelHref(roomId, 'people')}>People</a>

const People = ({roomId}: {roomId: string}) => {
  const chat = useChat()
  const [people, setPeople] = useState<readonly Person[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    chat.people.inRoom(roomId).then(setPeople, (e: Error) => setError(e.message))
  }, [chat, roomId])
  if (error) return <p className="error pad" role="alert">{error}</p>
  if (!people) return <p className="quiet pad">Loading…</p>
  return <ul className="pad">{people.map(({id, name, me}) => <li key={id}>{name}{me && ' (you)'} <small className="quiet">{id}</small></li>)}</ul>
}

export const peopleFeature = [
  roomActionsFacet.of({id: 'people', Component: OpenPeople}),
  panelsFacet.of({id: 'people', title: 'People', Component: People}),
]
