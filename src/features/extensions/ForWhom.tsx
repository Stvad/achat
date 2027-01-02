import {useRef, useState} from 'react'
import {RoomPicker} from '@/app/RoomPicker'
import {settle, Settled, useSettled} from '@/app/settled'
import {Sheet} from '@/app/Sheet'
import {useRoomNames} from '../roomNames'
import {Theirs} from './Shown'
import * as texts from './texts'

/** Oneself in all of achat, oneself in one conversation, or everybody there. For the last one it goes into the conversation (`Offer`). */
export type ForWhom = 'me' | 'one' | 'all'
const ANSWERS: readonly {kind: ForWhom; label: string; more: string}[] = [
  {kind: 'me', label: texts.justMeEverywhere, more: texts.nobodyElseIsTold},
  {kind: 'one', label: texts.justMeInOne, more: texts.nobodyElseIsTold},
  {kind: 'all', label: texts.everyoneInAChat, more: texts.everyoneInAChatMeans},
]

type Rooms = readonly string[] | null
/** Others do notice one that answers by itself, and only the device that it answers on knows of that. */
export const Where = ({rooms, mayBeNoticed = false}: {rooms: Rooms; mayBeNoticed?: boolean}) => {
  const {nameOf} = useRoomNames()
  return <p className="quiet">{rooms ? <Theirs text={texts.onlyIn(rooms.map(nameOf).join(', '))} /> : texts.everywhereForYou}{!mayBeNoticed && ` ${texts.nobodyElseIsTold}`}</p>
}

/** Once it's closed, the page under it takes no second half of a double tap: “Turn on” can lie right there. */
export const PickRoom = ({onPick, onClose}: {onPick: (roomId: string) => void; onClose: () => void}) => {
  const place = useRef<HTMLDivElement>(null)
  const settlePage = () => {
    const page = place.current?.closest('.extensions')
    if (page) settle(page)
  }
  return (
    <div className="settled" ref={place}>
      <Sheet label={texts.whichChat} wide onClose={() => {
        settlePage()
        onClose()
      }}>{close => (
        <Settled><RoomPicker onPick={roomId => {
          close()
          onPick(roomId)
        }} /></Settled>
      )}</Sheet>
    </div>
  )
}

/** While somebody decides about one. `here` is the conversation that they came from, which is taken until they choose another. The button for
 *  that is apart from the answers, or arrow keys would open a list on their way from one answer to the next. */
export const AskForWhom = ({answer, rooms, here, disabled, onAnswer}: {answer: ForWhom; rooms: Rooms; here: string | null; disabled: boolean; onAnswer: (answer: ForWhom, rooms: Rooms) => void}) => {
  const {nameOf} = useRoomNames()
  const [picking, setPicking] = useState(false)
  const inOne = rooms ?? (here === null ? null : [here])
  const roomsFor = {me: null, one: inOne, all: inOne && [inOne[0]]}
  return (
    <>
      <fieldset disabled={disabled}>
        <legend>{texts.whoShouldHaveIt}</legend>
        {ANSWERS.map(({kind, label, more}) => (
          <label key={kind}><input type="radio" name="for-whom" checked={answer === kind} onChange={() => onAnswer(kind, roomsFor[kind])} /><span>{label}<small>{more}</small></span></label>
        ))}
      </fieldset>
      {answer !== 'me' && <div className="where">
        {!rooms ? <p>{texts.whichChat}</p> : answer === 'one' ? <Where rooms={rooms} /> : <p><Theirs text={texts.everyoneIn(nameOf(rooms[0]))} /></p>}
        <button className="chip" disabled={disabled} onClick={() => setPicking(true)}>{rooms ? texts.change : texts.chooseAChat}</button>
      </div>}
      {picking && <PickRoom onPick={roomId => onAnswer(answer, [roomId])} onClose={() => setPicking(false)} />}
    </>
  )
}

const Answers = ({isOn, mayBeNoticed, onAnswer}: {isOn: boolean; mayBeNoticed: boolean; onAnswer: (answer: ForWhom) => void}) => (
  <div className="for-whom" {...useSettled<HTMLDivElement>()}>
    <h3 className="sheet-heading">{texts.whoShouldHaveIt}</h3>
    <ul className="actions">{ANSWERS.map(({kind, label, more}) => (
      <li key={kind}><button disabled={kind === 'all' && !isOn} onClick={() => onAnswer(kind)}>{label}<small>{kind !== 'all' ? !mayBeNoticed && more : isOn ? more : texts.turnOnFirst}</small></button></li>
    ))}</ul>
  </div>
)

/** For one that's there already. */
export const ChangeForWhom = ({rooms, mayBeNoticed, disabled, isOn, onChange, onOffer}: {rooms: Rooms; mayBeNoticed: boolean; disabled: boolean; isOn: boolean; onChange: (rooms: Rooms) => void; onOffer: () => void}) => {
  const [open, setOpen] = useState<'question' | 'rooms' | null>(null)
  const act = {me: () => onChange(null), one: () => setOpen('rooms'), all: onOffer}
  return (
    <div className="where">
      <Where rooms={rooms} mayBeNoticed={mayBeNoticed} />
      <button className="chip" disabled={disabled} onClick={() => setOpen('question')}>{texts.change}</button>
      {open === 'question' && <Sheet label={texts.whoShouldHaveIt} wide onClose={() => setOpen(now => (now === 'question' ? null : now))}>{close => (
        <Answers isOn={isOn} mayBeNoticed={mayBeNoticed} onAnswer={answer => {
          close()
          act[answer]()
        }} />
      )}</Sheet>}
      {open === 'rooms' && <PickRoom onPick={roomId => onChange([roomId])} onClose={() => setOpen(null)} />}
    </div>
  )
}
