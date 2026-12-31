import {useState} from 'react'
import type {Message} from '@/chat/api'
import {ABOUT_SIGN} from '@/chat/trust'
import {WarningWords} from './WarningWords'

/** Says why a message may not be what its sender wrote. Something true of a whole history gets
 *  a small sign that explains itself when tapped, and is as quiet for a screen reader; anything about one
 *  message is spelled out. */
export const TrustNote = ({issue}: {issue: NonNullable<Message['trustIssue']>}) => {
  const [open, setOpen] = useState(false)
  if (issue.level !== 'sign') return <span className={`trust ${issue.level}`}><WarningWords text={issue.text} /></span>
  return (
    <>
      <button className="trust-sign" title={issue.text} aria-label="About this message" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.2" /><path d="M8 7.2v3.6M8 5v.1" /></svg>
      </button>
      {open && <span className="trust note">{issue.text}. {ABOUT_SIGN}</span>}
    </>
  )
}
