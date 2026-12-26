import {useState} from 'react'
import type {Message} from '@/chat/api'

/** The only thing there's a sign for. Short, because a screen reader says it with every older message. */
const SIGN = 'From your backup, sender not checked'

/** Says why a message may not be what its sender wrote. Something true of a whole history gets
 *  a small sign that explains itself when tapped; anything about one message is spelled out. */
export const TrustNote = ({issue}: {issue: NonNullable<Message['trustIssue']>}) => {
  const [open, setOpen] = useState(false)
  if (issue.level !== 'sign') return <span className={`trust ${issue.level}`}>{issue.text}</span>
  return (
    <>
      <button className="trust-sign" title={issue.text} aria-label={SIGN} aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5 13.5 3.5v4c0 3.4-2.3 6-5.5 7-3.2-1-5.5-3.6-5.5-7v-4z" /><path d="M8 7.2v3.6M8 5v.1" /></svg>
      </button>
      {open && <span className="trust note">{issue.text}. All messages from before you signed in here say this. On a newer one, ask the person if it matters.</span>}
    </>
  )
}
