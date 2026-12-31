import {NOT_ENCRYPTED} from '@/chat/trust'
import './trust.css'

/** The words of a warning. What isn't encrypted has an open lock beside it wherever it's said, so that it also looks different from ordinary words
 *  where a theme's own words are as red. */
export const WarningWords = ({text}: {text: string}) => (
  <>{text === NOT_ENCRYPTED && <svg className="open-lock" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 7.5h9v6h-9zM5.5 7.5V4.8a2.5 2.5 0 0 1 4.800-1" /></svg>}{text}</>
)
