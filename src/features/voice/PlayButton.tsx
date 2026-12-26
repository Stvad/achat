import type {Playback} from './player'

export const PlayButton = ({state, onClick}: {state: Playback['state']; onClick: () => void}) => {
  const playing = state === 'playing' || state === 'loading'
  return (
    <button className="play" data-state={state} aria-label={playing ? 'Pause' : 'Play'} onClick={onClick}>
      <svg viewBox="0 0 24 24" aria-hidden><path d={playing ? 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z' : 'M8 4.8v14.4L19.5 12z'} /></svg>
    </button>
  )
}
