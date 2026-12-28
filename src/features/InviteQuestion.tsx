import {useEffect, useId, useState} from 'react'
import {useChat} from '@/app/context'
import {Picture} from '@/app/Picture'
import {dropSecondTap, useSettled} from '@/app/settled'
import {Sheet} from '@/app/Sheet'
import {plainName, TrustSign} from '@/app/TrustSign'
import type {Person} from '@/chat/api'
import './InviteQuestion.css'

/** `showModal` goes by the attribute, which React's `autoFocus` doesn't set. */
const focusFirst = (button: HTMLButtonElement | null) => button?.setAttribute('autofocus', '')

/** The person hears of an invitation at once, so it's asked first, with their address in view: anyone can have any name. */
export const InviteQuestion = ({roomId, isSpace, person: {id, name, picture}, onInvite, onClose}: {roomId: string; isSpace: boolean; person: Person; onInvite: () => void; onClose: () => void}) => {
  const {roomSettings} = useChat()
  const [readsHistory, setReadsHistory] = useState(!isSpace) // as long as it isn't known, too
  useEffect(() => {
    if (!isSpace) roomSettings.newcomersReadHistory(roomId).then(setReadsHistory, e => console.warn('Whether newcomers can read the history isn’t known', e))
  }, [roomSettings, roomId, isSpace])
  const about = useId()
  const question = `Invite ${plainName(name)}?`
  const settled = useSettled<HTMLDivElement>()
  return (
    <Sheet label={question} describedBy={about} onClose={onClose}>{close => (
      <div className="invite-question" {...settled}>
        <div className="about">
          <Picture id={id} name={name} picture={picture} shape="person" size="large" />
          <h3><span>{question}</span><TrustSign personId={id} /></h3>
          <div id={about}>
            <p className="quiet">{id}</p>
            {readsHistory && <p>They can also read what was written here before.</p>}
          </div>
        </div>
        <div className="answers">
          <button className="secondary" onClick={event => {
            dropSecondTap(event)
            close()
          }}>Cancel</button>
          <button className="primary" ref={focusFirst} onClick={event => {
            dropSecondTap(event)
            close()
            onInvite()
          }}>Invite</button>
        </div>
      </div>
    )}</Sheet>
  )
}
