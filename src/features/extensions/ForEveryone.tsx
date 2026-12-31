import {useState} from 'react'
import {useStill, useWholeChat} from '@/app/context'
import type {ChatApi} from '@/chat/api'
import {useAttempt} from '../useAttempt'
import {useForEveryone} from './useCodes'

/** Asks before it's opened to everyone. Resolves to whether everyone may then. */
export const decideForEveryone = async ({room, roomExtensions}: Pick<ChatApi, 'room' | 'roomExtensions'>, roomId: string, isOn: boolean): Promise<boolean> => {
  if (isOn && !confirm(`Let everyone in “${room(roomId)?.name ?? ''}” offer extensions, also people who join later? They can then also replace the extensions that are there, or remove them for everyone. Each person still decides which code runs for them.`)) return false
  await roomExtensions.setForEveryone(roomId, isOn)
  return isOn
}

/** Only for those who may decide it. */
export const ForEveryone = ({roomId}: {roomId: string}) => {
  const chat = useWholeChat()
  const found = useStill(useForEveryone(roomId))
  const [decided, setDecided] = useState<boolean | null>(null)
  const {busy, error, attempt} = useAttempt()
  if (!found?.mayDecide) return null
  const isOn = decided ?? found.isOn
  return (
    <div className="for-everyone">
      <label className="switch"><input type="checkbox" checked={isOn} disabled={busy} onChange={({target: {checked}}) => void attempt(async () => setDecided(await decideForEveryone(chat, roomId, checked)))} />
        Everyone here may offer extensions</label>
      <p className="quiet">{isOn ? 'They may also replace and remove those that are here. Each person still decides which code runs for them.' : 'Only people whose role allows it, such as admins.'}</p>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}
