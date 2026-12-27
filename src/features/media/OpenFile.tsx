import {useAction, usePlaceOf} from '@/app/actions'
import type {Message} from '@/chat/api'
import {documentName} from '@/chat/words'
import {useAttempt} from '../useAttempt'

/** Beside a file that achat can show, and nothing beside others. */
export const OpenFile = ({message}: {message: Message}) => {
  const open = useAction('message', 'open-file', usePlaceOf(message))
  const {busy, error, attempt} = useAttempt()
  if (!open) return null
  return (
    <>
      {' '}<button className="chip" aria-label={busy ? undefined : `Open ${documentName(message.body)}`} onClick={() => void attempt(open)} disabled={busy}>{busy ? 'Loading…' : 'Open'}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  )
}
