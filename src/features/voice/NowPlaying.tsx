import {useEffect, useSyncExternalStore} from 'react'
import {threadHref} from '@/app/route'
import {PlayButton} from './PlayButton'
import {SpeedControl} from './SpeedControl'
import {usePlayback, usePlayer} from './usePlayer'

/** Controls for what's playing while its message is out of sight. */
const Bar = ({id}: {id: string}) => {
  const player = usePlayer()
  const {state, position, duration} = usePlayback(id)
  const track = player.current()
  if (!track) return null
  return (
    <section className="now-playing" aria-label="Now playing">
      <PlayButton state={state} onClick={() => player.toggle(track)} />
      <a href={threadHref(track.roomId, track.threadId ?? null)}>{track.title}</a>
      <SpeedControl />
      <button className="icon-button" aria-label="Stop playing" onClick={() => player.stop()}>×</button>
      <span className="now-playing-line" aria-hidden><i style={{width: `${duration ? Math.min(100, (position / duration) * 100) : 0}%`}} /></span>
    </section>
  )
}

export const NowPlaying = () => {
  const player = usePlayer()
  const hidden = useSyncExternalStore(player.subscribe, () => {
    const id = player.current()?.id
    return id === undefined || player.isVisible(id) ? null : id
  })
  return hidden === null ? null : <Bar id={hidden} />
}

/** The room list is there for as long as someone is signed in, so this is also what ends the sound with it. */
export const NowPlayingInList = () => {
  const player = usePlayer()
  useEffect(() => () => player.stop(), [player])
  return <NowPlaying />
}
