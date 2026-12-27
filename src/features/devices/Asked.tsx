import {useState} from 'react'
import {useChat, useChatData} from '@/app/context'
import {screenHref, settingsHref} from '@/app/route'
import {ANOTHER_DEVICE} from './screen'
import {beQuiet, isQuiet} from './quiet'

/** Another device wants to be verified, or to verify this one. Only a line above the room list, because it can come at any time. */
export const Asked = () => {
  const {verification} = useChat()
  const asked = useChatData(chat => chat.verification.asked(), [])
  const [seen, setSeen] = useState<string | null>(null)
  const [warning, setWarning] = useState(false)
  if (warning) {
    return (
      <aside className="banner" role="alert">
        <span>Then someone else may know your password. Sign out the device you don’t know, then change your password.</span>
        <span className="choices"><button className="chip" onClick={() => setWarning(false)}>Close</button><a className="chip" href={settingsHref} onClick={() => setWarning(false)}>Show my devices</a></span>
      </aside>
    )
  }
  if (!asked || asked.id === seen || isQuiet()) return null
  const decline = () => {
    verification.decline()
    beQuiet()
  }
  if (!asked.canVerify) {
    return (
      <aside className="banner" key={asked.id}>
        <span>Another device wants to compare emoji with this one. Did you start that?</span>
        <span className="choices"><button className="chip" onClick={decline}>No</button><a className="chip" href={screenHref(ANOTHER_DEVICE)}>Yes, go on</a></span>
      </aside>
    )
  }
  const no = () => {
    decline()
    setWarning(true)
  }
  return (
    <aside className="banner" key={asked.id}>
      <span>A device wants to be verified. Did you just sign in somewhere?</span>
      <span className="choices"><button className="chip" onClick={no}>No</button><a className="chip" href={settingsHref} onClick={() => setSeen(asked.id)}>Yes, show my devices</a></span>
    </aside>
  )
}
