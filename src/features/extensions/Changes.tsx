import {useMemo, useState, type ReactNode} from 'react'
import {compare, nearChanges, type Part} from './compare'
import {Code, Theirs} from './Shown'

const TAGS = {same: 'span', gone: 'del', new: 'ins'} as const
const SPOKEN = {same: 'Stays:', gone: 'Gone:', new: 'New:'}
/** Each line is a box of its own, so nothing in it can look like another line, or like achat's words between them. */
const Lines = ({parts}: {parts: readonly Part[]}) => (
  <pre>{parts.map(({kind, lines}, i) => {
    const Tag = TAGS[kind]
    return lines.map((line, nth) => <Tag key={`${i} ${nth}`}>{nth === 0 && <span className="unseen">{SPOKEN[kind]} </span>}<Theirs text={line} />{'\n'}</Tag>)
  })}</pre>
)

const count = (parts: readonly Part[], kind: Part['kind']) => parts.reduce((sum, part) => sum + (part.kind === kind ? part.lines.length : 0), 0)
const inLines = (n: number) => `${n} ${n === 1 ? 'line' : 'lines'}`

/** Every line that isn't the same in both. */
export const Changes = ({parts}: {parts: readonly Part[]}) => (
  <figure className="changes">
    <figcaption>What changed since the version you have: {inLines(count(parts, 'new'))} new, {inLines(count(parts, 'gone'))} gone</figcaption>
    {nearChanges(parts).map((shown, i) => ('leftOut' in shown ? <p key={i} className="quiet">{shown.leftOut} lines stay as they are</p> : <Lines key={i} parts={shown} />))}
  </figure>
)

/** What changed, with all of the code one press away. Where a comparison would show less than that, only all of it. */
export const WhatChanged = ({before, now, children}: {before: string; now: string; children?: ReactNode}) => {
  const parts = useMemo(() => compare(before, now), [before, now])
  const [isAll, setAll] = useState(false)
  return (
    <>
      {!parts && <p>Too much is different for showing only what changed, so here’s all of it.</p>}
      <div className="choices">
        {parts && <button className="chip" onClick={() => setAll(!isAll)}>{isAll ? 'Show only what changed' : 'Show all of its code'}</button>}
        {children}
      </div>
      {parts && !isAll ? <Changes parts={parts} /> : <Code source={now} />}
    </>
  )
}
