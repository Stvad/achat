import {useChat, useChatData} from '@/app/context'
import {verifyHref} from '@/app/route'
import {usePerson} from './usePerson'

const From = ({personId}: {personId: string}) => {
  const {verifyPerson} = useChat()
  const {name} = usePerson(personId)
  return (
    <aside className="banner">
      <span>{name === personId ? name : `${name} (${personId})`} wants to compare emoji with you, so that you can be sure of each other. Are you together, or on a call?</span>
      <span className="choices"><button className="chip" onClick={() => verifyPerson.decline()}>No</button><a className="chip" href={verifyHref(personId)}>Go on</a></span>
    </aside>
  )
}

/** Someone else has asked. Only a line, because it can come at any time. */
export const Asked = () => {
  const asked = useChatData(chat => chat.verifyPerson.asked(), [])
  return asked && <From key={asked.id} personId={asked.personId} />
}
