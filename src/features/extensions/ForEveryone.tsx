import {useState} from 'react'
import {useAsk, type Question} from '@/app/ask'
import {useStill, useWholeChat} from '@/app/context'
import {useAttempt} from '../useAttempt'
import {useForEveryone} from './useCodes'

const whetherToOpen = (name: string): Question => ({
  title: `Let everyone in “${name}” share and change extensions?`,
  about: ['That includes people who join later. They can also replace extensions here, or remove them for everyone.', 'Each person still decides what runs for them.'],
  yes: 'Allow',
})

/** Only for those who may decide it. */
export const ForEveryone = ({roomId}: {roomId: string}) => {
  const chat = useWholeChat()
  const found = useStill(useForEveryone(roomId))
  /** What this person has just chosen, until it has come back. After that somebody else can change it. */
  const [decided, setDecided] = useState<boolean | null>(null)
  const {busy, error, attempt} = useAttempt()
  const ask = useAsk()
  if (decided !== null && found?.isOn === decided) setDecided(null)
  if (!found?.mayDecide) return null
  const decide = async (isOn: boolean) => {
    if (isOn && !(await ask(() => whetherToOpen(chat.room(roomId)?.name ?? '')))) return
    setDecided(isOn)
    const isChanged = await attempt(() => chat.roomExtensions.setForEveryone(roomId, isOn))
    if (!isChanged) setDecided(null)
  }
  const isOn = decided ?? found.isOn
  return (
    <div className="for-everyone">
      <label className="switch"><input type="checkbox" checked={isOn} disabled={busy} onChange={({target: {checked}}) => void decide(checked)} />
        Everyone here can share and change extensions</label>
      <p className="quiet">{isOn ? 'That includes replacing and removing the ones here. Each person still decides what runs for them.' : 'Right now only people whose role allows it can, such as admins.'}</p>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}
