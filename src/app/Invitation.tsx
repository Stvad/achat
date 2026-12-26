import {useEffect, useState} from 'react'
import type {Invitation as Details, RoomSummary} from '@/chat/api'
import {useChat} from './context'
import {RoomPicture} from './Picture'
import {roomHref, roomListHref} from './route'
import './Invitation.css'

/** What's shown in place of the conversation until an invitation is answered. */
export const Invitation = ({room}: {room: RoomSummary}) => {
  const chat = useChat()
  const [details, setDetails] = useState<Details | null>(null)
  const [busy, setBusy] = useState<'join' | 'decline' | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let gone = false
    chat.joining.invitation(room.id).then(found => !gone && setDetails(found), e => console.warn('Who sent the invitation isn’t known', e))
    return () => void (gone = true)
  }, [chat, room.id])
  const answer = async (choice: 'join' | 'decline') => {
    setBusy(choice)
    setError('')
    try {
      if (choice === 'join') await chat.joining.join({address: room.id, via: []})
      else {
        await chat.joining.leave(room.id)
        if (location.hash.startsWith(roomHref(room.id))) location.hash = roomListHref
      }
    } catch (e) {
      setError((e as Error).message)
      setBusy(null)
    }
  }
  const from = details?.from
  return (
    <div className="invitation">
      <div className="about">
        <RoomPicture room={room} size="large" />
        <h3>{room.name}</h3>
        {room.topic && <p className="quiet">{room.topic}</p>}
        <p>{from ? <>{from.name} invited you.<br /><small className="quiet">{from.id}</small></> : 'You’re invited.'}</p>
        {details?.reason && <blockquote>{details.reason}</blockquote>}
        {from && !details.known && <p className="quiet">You have no other conversation with them, so check that you know this address.</p>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        <button className="secondary" disabled={!!busy} onClick={() => void answer('decline')}>{busy === 'decline' ? 'Declining…' : 'Decline'}</button>
        <button className="primary" disabled={!!busy} onClick={() => void answer('join')}>{busy === 'join' ? 'Joining…' : 'Accept'}</button>
      </div>
    </div>
  )
}
