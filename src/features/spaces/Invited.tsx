import {useEffect, useState} from 'react'
import {useChat, useChatData} from '@/app/context'
import {screenHref} from '@/app/route'
import type {Invitation} from '@/chat/api'
import {useAttempt} from '../useAttempt'
import {SPACE} from './screens'
import {shorten} from './shorten'
import './spaces.css'

/** The next invitation takes the place of the one that was answered, so the second half of a double tap would answer that too. */
const READY_AFTER_MS = 400

const One = ({id, name, more}: {id: string; name: string; more: number}) => {
  const {joining} = useChat()
  const [details, setDetails] = useState<Invitation | null>(null)
  const {busy, error, attempt} = useAttempt()
  const [isNew, setIsNew] = useState(true)
  useEffect(() => {
    const timer = setTimeout(() => setIsNew(false), READY_AFTER_MS)
    return () => clearTimeout(timer)
  }, [])
  useEffect(() => {
    let left = false
    joining.invitation(id).then(found => left || setDetails(found), e => console.warn('Who sent the invitation isn’t known', e))
    return () => { left = true }
  }, [joining, id])
  const join = async () => {
    const here = location.hash
    const joined = await joining.join({address: id, via: []})
    if (location.hash === here) location.hash = screenHref(SPACE, joined)
  }
  const from = details?.from
  return (
    <aside className="banner space-invitation" aria-label="Invitation to a space">
      <span>{from ? `${shorten(from.name)} (${from.id}) invited you` : 'You’re invited'} to the space “{shorten(name)}”, a group of rooms.{from && !details.known && ' You have no conversation with them, so check that you know this address.'}</span>
      {details?.reason && <q>{shorten(details.reason, 200)}</q>}
      {error && <span className="error" role="alert">{error}</span>}
      <span className="choices">
        {more > 0 && <small className="quiet">{more} more after this</small>}
        <button className="chip" disabled={busy || isNew} onClick={() => void attempt(() => joining.leave(id))}>Decline</button>
        <button className="chip" disabled={busy || isNew} onClick={() => void attempt(join)}>Join</button>
      </span>
    </aside>
  )
}

/** The room list has no row for spaces, so without this nobody would hear of an invitation to one. */
export const Invited = () => {
  const [first, ...rest] = useChatData(chat => chat.spaces.invitations(), [])
  return first && <One key={first.id} {...first} more={rest.length} />
}
