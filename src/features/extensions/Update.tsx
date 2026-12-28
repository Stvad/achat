import type {MouseEvent, ReactNode} from 'react'
import {useExtensions} from '@/app/context'
import type {OwnExtension} from '@/chat/api'
import {readClaims} from '../../../shared/extension'
import {useRoomNames} from '../roomNames'
import {WhatChanged} from './Changes'
import {Where} from './ForWhom'
import {Claim, OFF, Theirs} from './Shown'

/** What an update ends, wherever somebody decides about one. */
export const EndsThen = ({id}: {id: string}) => {
  const {own} = useExtensions()
  const {nameOf} = useRoomNames()
  const waiting = own.waitingIn(id)
  return (
    <>
      {own.answers.rooms(id).length > 0 && <p>The one you have may answer messages by itself. New code may not, until you allow it again.</p>}
      {waiting.length > 0 && <p>“<Theirs text={waiting.map(nameOf).join(', ')} />” has the version that you have now, too. That one is turned off for you then, or both would work there.</p>}
    </>
  )
}

/** The warning for somebody who said yes to the version before, from the same person. */
export const DangerAsBefore = () => <p><b>Like the one you have, it can do everything that you can do in achat.</b> Only take it from someone you’d trust with all of your chats, and with your name.</p>

/** Another version of one that the person has, surely from the same person: what changed, and one button. It stays where it is.
 *  It never says that it's newer, because the server says when a message was sent. */
export const Update = ({extension: {id, rooms, from}, source, have, sentAt, besides, heading, whose, busy, error, onUpdate, onCancel, onChange, onBeside}: {
  extension: OwnExtension
  source: string
  /** The code that they have. */
  have: string
  sentAt: number | undefined
  /** What the message says besides, such as who asked for it. */
  besides: string | null | undefined
  heading: ReactNode
  whose: ReactNode
  busy: boolean
  error: string
  onUpdate: (event: MouseEvent) => void
  onCancel: (event: MouseEvent) => void
  onChange: () => void
  onBeside: () => void
}) => {
  const {own} = useExtensions()
  const {description} = readClaims(source)
  const isOlder = sentAt !== undefined && from?.sentAt !== undefined && sentAt < from.sentAt
  const isOff = OFF.includes(own.state(id).kind)
  return (
    <section>
      {heading}
      <p>This takes the place of the version you have, at once and on all of your devices.{isOlder && <b> Its message is older than that of the one you have.</b>}</p>
      {description && <Claim title="What its author says">{description}</Claim>}
      {whose}
      {besides && <Claim title="What else that message says"><Theirs text={besides} /></Claim>}
      <Where rooms={rooms} />
      {from?.isChanged && <p><b>You changed the one you have.</b> Your changes aren’t in this version.</p>}
      <EndsThen id={id} />
      <WhatChanged before={have} now={source} />
      <div className="choices">
        <button className="chip" onClick={onChange}>Change the code</button>
        <button className="chip" onClick={onBeside}>Add it as another one</button>
      </div>
      <DangerAsBefore />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        <button className="secondary" onClick={onCancel}>Cancel</button>
        <button className="primary" disabled={busy} onClick={onUpdate}>{isOlder ? 'Use this one' : 'Update'}{isOff && ' and turn on'}</button>
      </div>
    </section>
  )
}
