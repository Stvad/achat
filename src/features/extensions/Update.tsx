import type {MouseEvent} from 'react'
import {useExtensions} from '@/app/context'
import type {ExtensionPicture, OwnExtension} from '@/chat/api'
import {isSameCode, readClaims} from '../../../shared/extension'
import {useRoomNames} from '../roomNames'
import {ChangesOrAll} from './Changes'
import {Where} from './ForWhom'
import {Pictures} from './Pictures'
import {Claim, DangerAsBefore, Named, OFF, Theirs, Whose} from './Shown'
import {useCodes} from './useCodes'

/** What another version ends, wherever somebody decides about one. */
export const EndsThen = ({id, rooms = null, isBack = false}: {id: string; rooms?: OwnExtension['rooms']; /** About going back, and not about the version on the page. */ isBack?: boolean}) => {
  const {own} = useExtensions()
  const {nameOf} = useRoomNames()
  const waiting = own.waitingIn(id, rooms)
  return (
    <>
      {own.answers.rooms(id).length > 0 && <p>The version you have may reply by itself. You’ll have to allow that again {isBack ? 'if you go back' : 'for this one'}.</p>}
      {waiting.length > 0 && <p>“<Theirs text={waiting.map(nameOf).join(', ')} />” has the version that you have now, too. That one is turned off for you with another version, or both would work there.</p>}
    </>
  )
}
/** Says so, because nothing else tells an old version from a new one for sure. */
export const WasThere = ({id, source}: {id: string; source: string}) => {
  const {own} = useExtensions()
  const hash = own.previous(id)?.hash ?? null
  const codes = useCodes(hash === null ? [] : [hash])
  return isSameCode(codes?.get(hash ?? '') ?? '', source) && <p><b>You’ve had this version before.</b></p>
}

/** Another version of one that the person has, surely from the same person: what changed, and one button. It stays where it is.
 *  It never says that it's newer, because the server says when a message was sent. */
export const Update = ({extension, extension: {id, name, rooms}, source, have, pictures, from, besides, busy, error, onUpdate, onCancel, onChange, onBeside}: {
  extension: OwnExtension
  source: string
  /** The code that they have. */
  have: string
  pictures: readonly ExtensionPicture[]
  /** Whose message it's from. */
  from: NonNullable<OwnExtension['from']>
  /** What the message says besides, such as who asked for it. */
  besides: string | null | undefined
  busy: boolean
  error: string
  onUpdate: (event: MouseEvent) => void
  onCancel: (event: MouseEvent) => void
  onChange: () => void
  onBeside: () => void
}) => {
  const {own} = useExtensions()
  const {description} = readClaims(source)
  const before = extension.from
  const isOlder = from.sentAt !== undefined && before?.sentAt !== undefined && from.sentAt < before.sentAt
  const isOff = OFF.includes(own.state(id).kind)
  const isThere = isSameCode(have, source) // by now, such as from another device
  return (
    <section>
      <Named name={name} isNext />
      <p>{isThere ? 'You have this version.' : 'This takes the place of the version you have, at once and on all of your devices.'}{isOlder && <b> This was sent before the version you have.</b>}</p>
      <WasThere id={id} source={source} />
      {description && <Claim title="What the author says">{description}</Claim>}
      <Pictures pictures={pictures} />
      <Whose from={from} />
      {besides && <Claim title="The rest of the message"><Theirs text={besides} /></Claim>}
      <Where rooms={rooms} />
      {before?.isChanged && <p><b>You’ve changed the version you have yourself.</b> Your changes aren’t in this one, so updating drops them.</p>}
      <EndsThen id={id} />
      <ChangesOrAll before={have} now={source} />
      <div className="choices">
        <button className="chip" onClick={onChange}>Edit the code</button>
        <button className="chip" onClick={onBeside}>Add it as another one</button>
      </div>
      <DangerAsBefore />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="answers">
        <button className="secondary" onClick={onCancel}>{isThere ? 'Close' : 'Cancel'}</button>
        {!(isThere && !isOff) && <button className="primary" disabled={busy} onClick={onUpdate}>{isThere ? 'Turn on' : `${isOlder ? 'Use this version' : 'Update'}${isOff ? ' and turn on' : ''}`}</button>}
      </div>
    </section>
  )
}
