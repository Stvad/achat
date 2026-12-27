import {useRef, type MouseEvent} from 'react'
import {useFacet} from './context'
import {timelineButtonsFacet, type TimelineButton, type TimelineNow} from './extensionPoints'
import {SECOND_TAP_MS} from './settled'

const MOST = 99

/** Over the end of a conversation. */
export const TimelineButtons = ({now, ways}: {now: TimelineNow; ways: Omit<Parameters<TimelineButton['run']>[0], keyof TimelineNow>}) => {
  const buttons = useFacet(timelineButtonsFacet).flatMap(button => {
    const shown = button.show(now)
    return shown ? [{...shown, id: button.id, run: () => button.run({...now, ...ways})}] : []
  })
  /** The press before, and what else there was to press then. */
  const last = useRef<{at: number; id: string; beside: readonly string[]} | null>(null)
  /** The second half of a double tap must not lead further, nor press what has taken the place of the first. `useSettled` would also
   *  drop a tap right after somebody scrolled up, when the button has just come. */
  const press = (id: string, run: () => void | Promise<void>) => ({timeStamp}: MouseEvent) => {
    const before = last.current
    if (before && timeStamp - before.at < SECOND_TAP_MS && (id === before.id || !before.beside.includes(id))) return
    last.current = {at: timeStamp, id, beside: buttons.map(button => button.id)}
    Promise.resolve(run()).catch(error => console.warn('A button in a conversation didn’t work', error))
  }
  return buttons.length > 0 && (
    <div className="timeline-buttons">
      {buttons.map(({id, text, label, count = 0, run}) => (
        <button key={id} aria-label={label} onClick={press(id, run)}>{text}{count > 0 && <span className="badge" aria-hidden>{count > MOST ? `${MOST}+` : count}</span>}</button>
      ))}
    </div>
  )
}
