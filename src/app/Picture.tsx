import {useEffect, useRef, useState} from 'react'
import type {RoomSummary} from '@/chat/api'
import {useChat} from './context'
import {hueOf, initialsOf} from './pictureText'
import './Picture.css'

export interface PictureProps {
  /** Of the room or person: decides the colour behind the initials. */
  id: string
  name: string
  /** `picture` of a room or person. */
  picture: string | null
  /** People are round and groups are square, so the list tells them apart without words. */
  shape: 'person' | 'group'
  size?: 'small' | 'large'
}

/** The picture of a room or person, or its initials. Always beside the name, so it's hidden from screen readers. */
export const Picture = ({id, name, picture, shape, size = 'small'}: PictureProps) => {
  const chat = useChat()
  const element = useRef<HTMLSpanElement>(null)
  const [shown, setShown] = useState<{picture: string; url: string} | null>(null)
  useEffect(() => {
    if (!picture) return
    let gone = false
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return
      observer.disconnect()
      chat.pictures.url(picture).then(url => !gone && setShown({picture, url}), () => {}) // the initials stay
    }, {rootMargin: '300px 0px'})
    observer.observe(element.current!)
    return () => {
      gone = true
      observer.disconnect()
    }
  }, [chat, picture])
  return (
    <span ref={element} className={`picture ${shape}${size === 'large' ? ' large' : ''}`} data-hue={hueOf(id)} aria-hidden="true">
      {initialsOf(name)}
      {shown && shown.picture === picture && <img src={shown.url} alt="" draggable={false} />}
    </span>
  )
}

/** A direct chat looks like the person in it, everywhere. */
export const RoomPicture = ({room, size}: {room: RoomSummary; size?: PictureProps['size']}) => (
  <Picture id={room.personId ?? room.id} name={room.name} picture={room.picture} shape={room.direct ? 'person' : 'group'} size={size} />
)
