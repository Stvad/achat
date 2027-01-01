import {useState} from 'react'
import {useAsk, type Question} from '@/app/ask'
import {useStill, useWholeChat} from '@/app/context'
import {useAttempt} from '../useAttempt'
import {useForEveryone} from './useCodes'

const whetherToOpen = (name: string): Question => ({
  title: `Let everyone in “${name}” offer extensions?`,
  about: ['That includes people who join later. They can then also replace the extensions that are there, or remove them for everyone.', 'Each person still decides which code runs for them.'],
  yes: 'Let everyone',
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
        Everyone here may offer extensions</label>
      <p className="quiet">{isOn ? 'They may also replace and remove those that are here. Each person still decides which code runs for them.' : 'Only people whose role allows it, such as admins.'}</p>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}
