import {useState} from 'react'
import {UnlockForm} from './recovery/UnlockForm'
import {useRecovery, type Me} from './recovery/useRecovery'
import {recoveryHref} from './route'

const LATER_KEY = 'achat.recovery-later'
const WEEK_MS = 7 * 24 * 60 * 60 * 1000
const isPutOff = () => Date.now() - Number(localStorage.getItem(LATER_KEY)) < WEEK_MS

const Invitation = ({text, action}: {text: string; action: string}) => {
  const [hidden, setHidden] = useState(isPutOff)
  if (hidden) return null
  const later = () => {
    setHidden(true)
    try {
      localStorage.setItem(LATER_KEY, String(Date.now()))
    } catch (error) {
      console.warn('“Later” can’t be remembered', error)
    }
  }
  return (
    <aside className="banner">
      <span>{text}</span>
      <span className="choices"><button className="chip" onClick={later}>Later</button><a className="chip" href={recoveryHref}>{action}</a></span>
    </aside>
  )
}

const Unlock = ({engine}: Me) => {
  const [open, setOpen] = useState(false)
  if (open) return <UnlockForm engine={engine} className="banner"><a href={recoveryHref}>I can’t find it</a></UnlockForm>
  return (
    <aside className="banner">
      <span>Unlock your encrypted history on this device.</span>
      <button className="chip" onClick={() => setOpen(true)}>Enter recovery key</button>
    </aside>
  )
}

export const RecoveryBanner = (me: Me) => {
  switch (useRecovery(me)) {
    case 'locked':
      return <Unlock {...me} />
    case 'new':
    case 'unfinished':
      return <Invitation text="If you lose this device, you lose your messages. A recovery key brings them back." action="Set it up" />
    case 'unsaved':
      return <Invitation text="Your recovery key isn’t saved yet. Without it, losing this device means losing your messages." action="Save one" />
    case 'stranded':
      return <Invitation text="Your encryption keys aren’t on this device, and there’s no recovery key for them." action="What to do" />
    default:
      return null
  }
}
