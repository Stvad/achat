import {useState, type ReactNode} from 'react'
import {MOST_DRAWN, MOST_ON_PAGE, rowsIn} from './code'
import type {Part, Piece} from './compare'
import {Code, LaterOnly, Theirs} from './Shown'
import {useChanges} from './useChanges'

const TAGS = {same: 'span', gone: 'del', new: 'ins'} as const
const SPOKEN = {same: 'Stays:', gone: 'Gone:', new: 'New:'}
/** Each line is a box of its own, so nothing in it can look like another line, or like achat's words between them. */
const Lines = ({parts}: {parts: readonly Part[]}) => (
  <pre>{parts.map(({kind, lines}, i) => {
    const Tag = TAGS[kind]
    return lines.map((line, nth) => <Tag key={`${i} ${nth}`}>{nth === 0 && <span className="unseen">{SPOKEN[kind]} </span>}<Theirs text={line} /></Tag>)
  })}</pre>
)

const count = (pieces: readonly Piece[], kind: Part['kind']) =>
  pieces.flatMap(piece => ('leftOut' in piece ? [] : piece)).reduce((sum, part) => sum + (part.kind === kind ? part.lines.length : 0), 0)
const inLines = (n: number) => `${n.toLocaleString('en')} ${n === 1 ? 'line' : 'lines'}`

const NOW = 'the version you have'
/** As long code does, so that the buttons below it stay in reach. */
const Scrolling = ({rows, children}: {rows: number; children: ReactNode}) => (rows > MOST_ON_PAGE ? <div className={rows > MOST_DRAWN ? 'in-box drawn-later' : 'in-box'} tabIndex={0}>{children}</div> : children)
const rowsOf = (pieces: readonly Piece[]) => pieces.reduce((all, piece) => all + ('leftOut' in piece ? 1 : piece.reduce((sum, {lines}) => sum + lines.reduce((rows, line) => rows + rowsIn(line), 0), 0)), 0)
const Pieces = ({pieces, since}: {pieces: readonly Piece[]; since: string}) => {
  const rows = rowsOf(pieces)
  return (
    <figure className="changes">
      <figcaption>What changed since {since}: {inLines(count(pieces, 'new'))} new, {inLines(count(pieces, 'gone'))} gone{rows > MOST_ON_PAGE && '. Scroll in it to see all of it'}{rows > MOST_DRAWN && <LaterOnly />}</figcaption>
      <Scrolling rows={rows}>{pieces.map((piece, i) => ('leftOut' in piece ? <p key={i} className="quiet">{piece.leftOut.toLocaleString('en')} lines stay as they are</p> : <Lines key={i} parts={piece} />))}</Scrolling>
    </figure>
  )
}
const Comparing = () => <p className="quiet" role="status">Looking at what changed…</p>

const MUCH = 'Too much is different for showing only what changed'
/** What changed, or all of the code, one press apart. Nobody may say yes before there's something to read, and it mustn't change under their finger. So what
 *  isn't compared yet begins with all of it, and stays so until they press. */
const Either = ({pieces, since, all}: {pieces: readonly Piece[] | undefined; since: string; all: ReactNode}) => {
  const [isAll, setAll] = useState(pieces === undefined)
  return (
    <>
      {pieces ? <div className="choices"><button className="chip" onClick={() => setAll(!isAll)}>{isAll ? 'Show only what changed' : 'Show all of its code'}</button></div> : <Comparing />}
      {pieces && !isAll ? <Pieces pieces={pieces} since={since} /> : all}
    </>
  )
}

/** What changed, besides all of the code. Where a comparison would show less than that, `otherwise` stands in its place, or a word that there's none. */
export const Changes = ({before, now, since = NOW, otherwise}: {before: string; now: string; since?: string; otherwise?: ReactNode}) => {
  const pieces = useChanges(before, now)
  /** It didn't have to be waited for. */
  const [isAtOnce] = useState(pieces !== undefined)
  if (pieces === null) return <><p>{MUCH} since {since}.</p>{otherwise}</>
  if (otherwise && !isAtOnce) return <Either pieces={pieces} since={since} all={otherwise} />
  return pieces ? <Pieces pieces={pieces} since={since} /> : <Comparing />
}

/** What changed, with all of the code one press away. Where a comparison would show less than that, only all of it. */
export const ChangesOrAll = ({before, now}: {before: string; now: string}) => {
  const pieces = useChanges(before, now)
  return pieces === null ? <><p>{MUCH}, so here’s all of it.</p><Code source={now} /></> : <Either pieces={pieces} since={NOW} all={<Code source={now} />} />
}
