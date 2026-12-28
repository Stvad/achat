import {useState} from 'react'
import {RoomPicker} from '@/app/RoomPicker'
import {useSettled} from '@/app/settled'
import {Sheet} from '@/app/Sheet'
import {useRoomNames} from '../roomNames'
import {Theirs} from './Shown'

/** Oneself in all of achat, oneself in one conversation, or everybody there. For the last one it goes into the conversation (`Offer`). */
export type ForWhom = 'me' | 'one' | 'all'
const QUESTION = 'For whom?'
const ANSWERS: readonly {kind: ForWhom; label: string; more?: string}[] = [
  {kind: 'me', label: 'For me, in all of achat'},
  {kind: 'one', label: 'For me, in one conversation'},
  {kind: 'all', label: 'For everybody in a conversation', more: 'Each of them is asked, you too, and turns it on for themselves. Only where you may change the conversation.'},
]

type Rooms = readonly string[] | null
export const Where = ({rooms}: {rooms: Rooms}) => {
  const {nameOf} = useRoomNames()
  return <p className="quiet">{rooms ? <>Only for you, and only in <Theirs text={rooms.map(nameOf).join(', ')} />. achat gives it nothing of other conversations.</> : 'Only for you, in all of achat'}</p>
}

const Picker = ({onPick, onClose}: {onPick: (rooms: readonly string[]) => void; onClose: () => void}) => (
  <Sheet label="In which conversation?" wide onClose={onClose}>{close => (
    <RoomPicker onPick={id => {
      close()
      onPick([id])
    }} />
  )}</Sheet>
)

/** While somebody decides about one. The button for the conversation is apart from the answers, or arrow keys would open a list on their way
 *  from one answer to the next. */
export const AskForWhom = ({answer, rooms, onAnswer}: {answer: ForWhom; rooms: Rooms; onAnswer: (answer: ForWhom, rooms: Rooms) => void}) => {
  const [picking, setPicking] = useState(false)
  return (
    <>
      <fieldset>
        <legend>{QUESTION}</legend>
        {ANSWERS.map(({kind, label, more}) => (
          <label key={kind}><input type="radio" name="for-whom" checked={answer === kind} onChange={() => onAnswer(kind, kind === 'me' ? null : rooms)} /><span>{label}{more && <small>{more}</small>}</span></label>
        ))}
      </fieldset>
      {answer === 'one' && <div className="where">
        {rooms ? <Where rooms={rooms} /> : <p>In which one?</p>}
        <button className="chip" onClick={() => setPicking(true)}>{rooms ? 'Another conversation' : 'Choose a conversation'}</button>
      </div>}
      {picking && <Picker onPick={chosen => onAnswer('one', chosen)} onClose={() => setPicking(false)} />}
    </>
  )
}

const Answers = ({onAnswer}: {onAnswer: (answer: ForWhom) => void}) => (
  <div className="for-whom" {...useSettled<HTMLDivElement>()}>
    <h3 className="sheet-heading">{QUESTION}</h3>
    {ANSWERS.map(({kind, label, more}) => (
      <button key={kind} onClick={() => onAnswer(kind)}>{label}{more && <small>{more} Yours stays as it is.</small>}</button>
    ))}
  </div>
)

/** For one that's there already. */
export const ChangeForWhom = ({rooms, disabled, onChange, onOffer}: {rooms: Rooms; disabled: boolean; onChange: (rooms: Rooms) => void; onOffer: () => void}) => {
  const [open, setOpen] = useState<'question' | 'rooms' | null>(null)
  const act = {me: () => onChange(null), one: () => setOpen('rooms'), all: onOffer}
  return (
    <div className="where">
      <Where rooms={rooms} />
      <button className="chip" disabled={disabled} onClick={() => setOpen('question')}>Change for whom</button>
      {open === 'question' && <Sheet label={QUESTION} wide onClose={() => setOpen(now => (now === 'question' ? null : now))}>{close => (
        <Answers onAnswer={answer => {
          close()
          act[answer]()
        }} />
      )}</Sheet>}
      {open === 'rooms' && <Picker onPick={onChange} onClose={() => setOpen(null)} />}
    </div>
  )
}
