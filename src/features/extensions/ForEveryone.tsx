import {useEffect, useState} from 'react'
import {useWholeChat} from '@/app/context'
import type {ChatApi} from '@/chat/api'
import {useAttempt} from '../useAttempt'
import {inTime, SOON_MS} from './inTime'

/** Asks before it's opened to everyone. Resolves to whether everyone may then. */
export const decideForEveryone = async ({room, roomExtensions}: Pick<ChatApi, 'room' | 'roomExtensions'>, roomId: string, isOn: boolean): Promise<boolean> => {
  if (isOn && !confirm(`Let everyone in “${room(roomId)?.name ?? ''}” offer extensions there? That’s also whoever comes later. They can then put new versions in the place of the extensions that are there, and remove them for everyone. Each person still decides which code runs for them.`)) return false
  await roomExtensions.setForEveryone(roomId, isOn)
  return isOn
}

/** Only for those who may decide it. */
export const ForEveryone = ({roomId}: {roomId: string}) => {
  const chat = useWholeChat()
  const [isOn, setIsOn] = useState<boolean | null>(null)
  const {busy, error, attempt} = useAttempt()
  useEffect(() => {
    let isOver = false
    inTime(chat.roomExtensions.forEveryone(roomId), SOON_MS).then(found => { if (!isOver) setIsOn(found.mayDecide ? found.isOn : null) }, failure => console.warn('Who may offer extensions isn’t known', failure))
    return () => { isOver = true }
  }, [chat, roomId])
  if (isOn === null) return null
  return (
    <div className="for-everyone">
      <label className="switch"><input type="checkbox" checked={isOn} disabled={busy} onChange={({target: {checked}}) => void attempt(async () => setIsOn(await decideForEveryone(chat, roomId, checked)))} />
        Everyone here may offer extensions</label>
      <p className="quiet">{isOn ? 'They may also change and remove those that are here. Each person still decides which code runs for them.' : 'Now only people with a role that allows it, such as admins.'}</p>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}
