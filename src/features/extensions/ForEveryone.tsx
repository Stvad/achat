import {useState} from 'react'
import {useAsk, type Question} from '@/app/ask'
import {useStill, useWholeChat} from '@/app/context'
import {useAttempt} from '../useAttempt'
import * as texts from './texts'
import {useForEveryone} from './useCodes'

const whetherToOpen = (name: string): Question => ({
  title: texts.askEveryoneMay(name),
  about: [texts.askEveryoneMayMeans, texts.eachStillDecides],
  yes: texts.allow,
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
        {texts.everyoneMay}</label>
      <p className="quiet">{isOn ? texts.everyoneMayMeans : texts.onlySomeMay}</p>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}
