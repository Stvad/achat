import {Fragment, useState} from 'react'
import type {Happening, Message} from '@/chat/api'
import {useFacet} from './context'
import {happeningWordsFacet, pickWords, type LinePart} from './extensionPoints'
import './Happened.css'

/** More in a row than this wait behind a button, the oldest first. */
const AT_FIRST = 10

export type Row = {at: number; message: Message; happened?: undefined} | {at: number; message?: undefined; happened: readonly Happening[]}
export const dayOf = (at: number) => new Date(at).toDateString()

/** Messages with what happened between them, in one row for each day. `before` is the message before these. */
export const weave = (messages: readonly Message[], before: Message | undefined, happenings: readonly Happening[]): Row[] => {
  const after = Map.groupBy(happenings, happening => happening.after)
  const between = (message: Message | undefined): Row[] => {
    const rows: {at: number; happened: Happening[]}[] = []
    for (const happening of after.get(message?.id ?? null) ?? []) {
      const last = rows.at(-1)
      if (last && dayOf(last.at) === dayOf(happening.at)) last.happened.push(happening)
      else rows.push({at: happening.at, happened: [happening]})
    }
    return rows
  }
  return [...between(before), ...messages.flatMap((message): Row[] => [{at: message.sentAt, message}, ...between(message)])]
}

/** Whether one sentence can say both: the same person did them, or everybody for themselves. */
const goTogether = (one: Happening, other: Happening) =>
  one.kind === other.kind && (one.by.id === other.by.id || one.kind === 'joined' || one.kind === 'left')

const Part = ({part}: {part: LinePart}) => (typeof part === 'string' ? part : <bdi className="theirs">{part.theirs}</bdi>)

/** A quiet line in the middle for what happened there. It has nothing of a message: nobody wrote it. */
export const Happened = ({happened}: {happened: readonly Happening[]}) => {
  const words = useFacet(happeningWordsFacet)
  const [all, setAll] = useState(false)
  const earlier = all ? 0 : Math.max(0, happened.length - AT_FIRST)
  const together: Happening[][] = []
  for (const happening of happened.slice(earlier)) {
    const last = together.at(-1)
    if (last && goTogether(last[0], happening)) last.push(happening)
    else together.push([happening])
  }
  const said = together.map(some => pickWords(words, some[0].kind)?.say(some) ?? []).filter(parts => parts.length > 0)
  return said.length > 0 && (
    <li className="happened">
      {earlier > 0 && <button onClick={() => setAll(true)}>{earlier} earlier</button>}
      {said.map((parts, i) => (
        <Fragment key={i}>{(i > 0 || earlier > 0) && '\u00A0· '}{parts.map((part, at) => <Part key={at} part={part} />)}</Fragment>
      ))}
    </li>
  )
}
