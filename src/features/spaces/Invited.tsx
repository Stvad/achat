import {useEffect, useState} from 'react'
import {useChat, useChatData} from '@/app/context'
import {screenHref} from '@/app/route'
import type {Invitation} from '@/chat/api'
import {useAttempt} from '../useAttempt'
import {SPACE} from './screens'

const One = ({id, name}: {id: string; name: string}) => {
  const {joining} = useChat()
  const [details, setDetails] = useState<Invitation | null>(null)
  const {busy, error, attempt} = useAttempt()
  useEffect(() => {
    let left = false
    joining.invitation(id).then(found => left || setDetails(found), e => console.warn('Who sent the invitation isn’t known', e))
    return () => { left = true }
  }, [joining, id])
  const from = details?.from
  return (
    <aside className="banner" aria-label="Invitation to a space">
      <span>{from ? `${from.name} (${from.id}) invited you` : 'You’re invited'} to the space “{name}”, a group of rooms.{from && !details.known && ' You have no conversation with them, so check that you know this address.'}</span>
      {error && <span className="error" role="alert">{error}</span>}
      <span className="choices">
        <button className="chip" disabled={busy} onClick={() => void attempt(() => joining.leave(id))}>Decline</button>
        <button className="chip" disabled={busy} onClick={() => void attempt(async () => { location.hash = screenHref(SPACE, await joining.join({address: id, via: []})) })}>Join</button>
      </span>
    </aside>
  )
}

/** The room list has no row for spaces, so without this nobody would hear of an invitation to one. */
export const Invited = () => {
  const invitation = useChatData(chat => chat.spaces.invitations().at(0), [])
  return invitation && <One key={invitation.id} {...invitation} />
}
