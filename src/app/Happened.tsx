import {useState} from 'react'
import type {Happening, Message} from '@/chat/api'
import {useChatData, useFacet} from './context'
import {dayOf} from './dates'
import {happeningWordsFacet, type LinePart} from './extensionPoints'
import {useStill} from './still'
import './Happened.css'

/** Of more sentences in a row than this, the older ones wait behind a button. */
const AT_FIRST = 10

/** Only those that a line says something of, or there would be a day with nothing in it. */
export const useHappenings = (roomId: string) => {
  const words = useFacet(happeningWordsFacet)
  return useStill(useChatData(chat => chat.happenings(roomId), [roomId])).filter(one => (words.find(({id}) => id === one.kind)?.say([one]) ?? []).length > 0)
}

/** Each as long as `belong` holds between its first and the next. */
const inRuns = (all: readonly Happening[], belong: (first: Happening, next: Happening) => boolean): Happening[][] => {
  const runs: Happening[][] = []
  for (const next of all) {
    const last = runs.at(-1)
    if (last && belong(last[0], next)) last.push(next)
    else runs.push([next])
  }
  return runs
}

export type Row = {id: string; at: number} & ({message: Message; happened?: undefined} | {message?: undefined; happened: readonly Happening[]})
/** Messages with what happened between them, in one row for each day. `before` is the message before these. */
export const weave = (messages: readonly Message[], before: Message | undefined, happenings: readonly Happening[]): Row[] => {
  const after = Map.groupBy(happenings, happening => happening.after)
  // Older ones come in front, and must not make it another row: it would close, and what's being read would move.
  const between = (message: Message | undefined, next: Message | undefined): Row[] =>
    inRuns(after.get(message?.id ?? null) ?? [], (first, next) => dayOf(first.at) === dayOf(next.at))
      .map((happened, i, {length}) => ({id: `${length - i} before ${next?.id ?? 'the end'}`, at: happened[0].at, happened}))
  return [...between(before, messages[0]), ...messages.flatMap((message, i): Row[] => [{id: message.id, at: message.sentAt, message}, ...between(message, messages[i + 1])])]
}

const FOR_THEMSELVES: readonly Happening['kind'][] = ['joined', 'left', 'unclear']
/** Whether one sentence can say both: the same person did them, or everybody for themselves. */
const goTogether = (one: Happening, other: Happening) =>
  one.kind === other.kind && (one.by.id === other.by.id || FOR_THEMSELVES.includes(one.kind))

/** For itself, so that nothing in it turns the direction of the next. */
const Sentence = ({parts}: {parts: readonly LinePart[]}) => <bdi>{parts.map((part, i) => (typeof part === 'string' ? part : <bdi key={i} className="theirs">“{part.theirs}”</bdi>))}</bdi>

/** A quiet line in the middle for what happened there. It has nothing of a message: nobody wrote it. */
export const Happened = ({happened}: {happened: readonly Happening[]}) => {
  const words = useFacet(happeningWordsFacet)
  const [all, setAll] = useState(false)
  const say = (some: readonly Happening[]) => {
    const ofKind = words.find(({id}) => id === some[0].kind)
    const parts = ofKind?.say(some) ?? []
    return parts.length > 0 ? [{some, parts, fixed: ofKind!.fixed}] : []
  }
  const sentences = inRuns(happened, goTogether).flatMap(say)
  const earlier = all ? [] : sentences.slice(0, -AT_FIRST)
  // Or whoever joins could rename the chat until nobody sees it.
  const kept = Map.groupBy(earlier.filter(({fixed}) => fixed).flatMap(({some}) => some), ({kind}) => kind)
  const isHiding = earlier.some(({fixed}) => !fixed)
  const shown = [...[...kept.values()].flatMap(say), ...sentences.slice(earlier.length)]
  return shown.length > 0 && (
    <li className="happened">
      {isHiding && <button onClick={() => setAll(true)}>{earlier.length} earlier</button>}
      {shown.map(({parts}, i) => [(i > 0 || isHiding) && '\u00A0· ', <Sentence key={i} parts={parts} />])}
    </li>
  )
}
