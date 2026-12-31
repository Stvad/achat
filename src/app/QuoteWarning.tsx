import type {TrustIssue} from '@/chat/api'
import './quote.css'
import {WarningWords} from './WarningWords'

/** For words shown away from their message. The sign can't explain itself here: the message is where it does. */
export const QuoteWarning = ({issue: {level, text}}: {issue: TrustIssue}) => (level === 'sign'
  ? <svg className="quote-sign" viewBox="0 0 16 16" role="img" aria-label={text}><title>{text}</title><circle cx="8" cy="8" r="6.2" /><path d="M8 7.2v3.6M8 5v.1" /></svg>
  : <span className={`trust ${level}`}><WarningWords text={text} /></span>)
