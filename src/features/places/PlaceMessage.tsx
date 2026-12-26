import {useEffect, useState} from 'react'
import {useChat} from '@/app/context'
import type {Message, Place, SharedPlace} from '@/chat/api'
import {coordinates, formatDistance, mapsHref} from './maps'
import {PinIcon} from './PinIcon'

const clock = new Intl.DateTimeFormat([], {hour: 'numeric', minute: '2-digit'})
const dayAndClock = new Intl.DateTimeFormat([], {weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'})
const when = (at: number) => (new Date(at).toDateString() === new Date().toDateString() ? clock : dayAndClock).format(at)

const aboutPlace = (place: Place) => [coordinates(place), place.accuracy !== null && `within ${formatDistance(place.accuracy)}`].filter(Boolean).join(', ')
const aboutLive = ({until, updatedAt, ended}: NonNullable<SharedPlace['live']>) => [
  ended ? 'Sharing has ended' : `Until ${when(until)}`,
  // A clock that is ahead would have it updated later than now.
  updatedAt !== null && updatedAt <= Date.now() && `${ended ? 'last seen' : 'updated'} ${when(updatedAt)}`,
].filter(Boolean).join(', ')

/** Longer than this a timer fires at once. */
const LONGEST_TIMER_MS = 2 ** 31 - 1

/** Draws again when sharing ends, because nobody sends a message about that. */
const useEnd = (live: SharedPlace['live']) => {
  const [, again] = useState(0)
  const until = live && !live.ended ? live.until : null
  useEffect(() => {
    if (until === null) return
    const timer = setTimeout(() => again(n => n + 1), Math.min(LONGEST_TIMER_MS, until - Date.now()))
    return () => clearTimeout(timer)
  })
}

/** There's no picture of a map, because whoever draws one would learn of every place somebody looks at. */
export const PlaceMessage = ({message}: {message: Message}) => {
  const {place, live} = useChat().places.of(message)!
  useEnd(live)
  const title = live ? 'Live location' : 'Location'
  const about = (
    <>
      <PinIcon />
      <span className="place-about">
        <b>{title}</b>
        {message.body !== title && <span>“{message.body}”</span>}
        {live && <small>{aboutLive(live)}</small>}
        <small>{place ? aboutPlace(place) : live && !live.ended ? 'Waiting to hear where' : 'achat can’t tell where this is.'}</small>
        {place && <span className="place-open">Open in Google Maps</span>}
      </span>
    </>
  )
  if (!place) return <div className="place">{about}</div>
  return <a className="place" href={mapsHref(place)} target="_blank" rel="noreferrer noopener" draggable={false} data-hold>{about}</a>
}
