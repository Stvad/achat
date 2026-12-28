import {BAR_WIDTH, BARS_HEIGHT, barsPath} from './bars'

/** More than fit on any screen. The stylesheet cuts off what's too much, on the left. */
const MOST_BARS = 1000

/** How loud it has been until now, the latest on the right. */
export const LiveLevels = ({levels}: {levels: readonly number[]}) => {
  const bars = levels.slice(-MOST_BARS)
  return (
    <span className="live-levels" aria-hidden>
      <svg width={bars.length * BAR_WIDTH} height={BARS_HEIGHT}><path d={barsPath(bars, .25)} /></svg>
    </span>
  )
}
