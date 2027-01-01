import {useState, type ReactNode} from 'react'
import {nearChanges, type Part} from './compare'
import {Code, Theirs} from './Shown'
import {useParts} from './useParts'

const TAGS = {same: 'span', gone: 'del', new: 'ins'} as const
const SPOKEN = {same: 'Stays:', gone: 'Gone:', new: 'New:'}
/** Each line is a box of its own, so nothing in it can look like another line, or like achat's words between them. */
const Lines = ({parts}: {parts: readonly Part[]}) => (
  <pre>{parts.map(({kind, lines}, i) => {
    const Tag = TAGS[kind]
    return lines.map((line, nth) => <Tag key={`${i} ${nth}`}>{nth === 0 && <span className="unseen">{SPOKEN[kind]} </span>}<Theirs text={line} /></Tag>)
  })}</pre>
)

const count = (parts: readonly Part[], kind: Part['kind']) => parts.reduce((sum, part) => sum + (part.kind === kind ? part.lines.length : 0), 0)
const inLines = (n: number) => `${n} ${n === 1 ? 'line' : 'lines'}`

const NOW = 'the version you have'
const Pieces = ({parts, since}: {parts: readonly Part[]; since: string}) => (
  <figure className="changes">
    <figcaption>What changed since {since}: {inLines(count(parts, 'new'))} new, {inLines(count(parts, 'gone'))} gone</figcaption>
    {nearChanges(parts).map((piece, i) => ('leftOut' in piece ? <p key={i} className="quiet">{piece.leftOut} lines stay as they are</p> : <Lines key={i} parts={piece} />))}
  </figure>
)
const Comparing = () => <p className="quiet" role="status">Looking at what changed…</p>

/** What changed, besides all of the code. Where a comparison would show less than that, `otherwise` stands in its place, or a word that there's none. */
export const Changes = ({before, now, since = NOW, otherwise}: {before: string; now: string; since?: string; otherwise?: ReactNode}) => {
  const parts = useParts(before, now)
  if (parts === undefined) return <><Comparing />{otherwise}</>
  return parts ? <Pieces parts={parts} since={since} /> : <><p>Too much is different for showing only what changed since {since}.</p>{otherwise}</>
}

/** What changed, with all of the code one press away. Where a comparison would show less than that, only all of it. */
export const ChangesOrAll = ({before, now}: {before: string; now: string}) => {
  const parts = useParts(before, now)
  // Nobody may say yes before there's something to read, and it mustn't change under their finger. So what isn't compared yet begins with all of it.
  const [isAll, setAll] = useState(parts === undefined)
  return (
    <>
      {parts === undefined ? <Comparing /> : parts ? <div className="choices"><button className="chip" onClick={() => setAll(!isAll)}>{isAll ? 'Show only what changed' : 'Show all of its code'}</button></div>
        : <p>Too much is different for showing only what changed, so here’s all of it.</p>}
      {parts && !isAll ? <Pieces parts={parts} since={NOW} /> : <Code source={now} />}
    </>
  )
}
