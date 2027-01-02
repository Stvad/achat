import {useEffect, useState, type ReactNode} from 'react'
import {countLines, MOST_DRAWN, MOST_ON_PAGE, rowsIn} from './code'
import type {Part, Piece} from './compare'
import {Code, LaterOnly, Theirs} from './Shown'
import * as texts from './texts'
import {useChanges} from './useChanges'

const TAGS = {same: 'span', gone: 'del', new: 'ins'} as const
/** Each line is a box of its own, so nothing in it can look like another line, or like achat's words between them. */
const Lines = ({parts}: {parts: readonly Part[]}) => (
  <pre>{parts.map(({kind, lines}, i) => {
    const Tag = TAGS[kind]
    return lines.map((line, nth) => <Tag key={`${i} ${nth}`}>{nth === 0 && <span className="unseen">{texts.spoken[kind]} </span>}<Theirs text={line} /></Tag>)
  })}</pre>
)

const count = (pieces: readonly Piece[], kind: Part['kind']) =>
  pieces.flatMap(piece => ('leftOut' in piece ? [] : piece)).reduce((sum, part) => sum + (part.kind === kind ? part.lines.length : 0), 0)

/** As long code does, so that the buttons below it stay in reach. */
const Scrolling = ({rows, children}: {rows: number; children: ReactNode}) => (rows > MOST_ON_PAGE ? <div className={rows > MOST_DRAWN ? 'in-box drawn-later' : 'in-box'} tabIndex={0}>{children}</div> : children)
const rowsOf = (pieces: readonly Piece[]) => pieces.reduce((all, piece) => all + ('leftOut' in piece ? 1 : piece.reduce((sum, {lines}) => sum + lines.reduce((rows, line) => rows + rowsIn(line), 0), 0)), 0)
const Pieces = ({pieces, since, onRows}: {pieces: readonly Piece[]; since: string; onRows?: (rows: number) => void}) => {
  const rows = rowsOf(pieces)
  useEffect(() => {
    onRows?.(rows)
    return () => onRows?.(0)
  }, [onRows, rows])
  return (
    <figure className="changes">
      <figcaption>{texts.changedSince(since)} {texts.addedAndRemoved(texts.lines(count(pieces, 'new')), count(pieces, 'gone').toLocaleString('en'))}{rows > MOST_ON_PAGE && `. ${texts.scrollForAll}`}{rows > MOST_DRAWN && <LaterOnly />}</figcaption>
      <Scrolling rows={rows}>{pieces.map((piece, i) => ('leftOut' in piece ? <p key={i} className="quiet">{texts.unchangedLines(piece.leftOut)}</p> : <Lines key={i} parts={piece} />))}</Scrolling>
    </figure>
  )
}
const Comparing = () => <p className="quiet" role="status">{texts.comparing}</p>

const AllOfIt = ({source, onRows}: {source: string; onRows?: (rows: number) => void}) => {
  useEffect(() => {
    onRows?.(countLines(source))
    return () => onRows?.(0)
  }, [onRows, source])
  return <Code source={source} />
}

/** What changed, or all of the code, one press apart. Nobody may say yes before there's something to read, and it mustn't change under their finger. So what
 *  isn't compared yet begins with all of it, and stays so until they press. */
const Either = ({pieces, since, all, onRows}: {pieces: readonly Piece[] | undefined; since: string; all: ReactNode; onRows?: (rows: number) => void}) => {
  const [isAll, setAll] = useState(pieces === undefined)
  return (
    <>
      {pieces ? <div className="choices"><button className="chip" onClick={() => setAll(!isAll)}>{isAll ? texts.onlyWhatChanged : texts.showAllCode}</button></div> : <Comparing />}
      {pieces && !isAll ? <Pieces pieces={pieces} since={since} onRows={onRows} /> : all}
    </>
  )
}

/** What changed, besides all of the code. Where a comparison would show less than that, `otherwise` stands in its place, or a word that there's none. `onRows`
 *  hears how long it is, and 0 once it's gone. */
export const Changes = ({before, now, since = texts.versionYouHave, otherwise, onRows}: {before: string; now: string; since?: string; otherwise?: ReactNode; onRows?: (rows: number) => void}) => {
  const pieces = useChanges(before, now)
  /** It didn't have to be waited for. */
  const [isAtOnce] = useState(pieces !== undefined)
  if (pieces === null) return <><p>{texts.tooDifferent(since)}</p>{otherwise}</>
  if (otherwise && !isAtOnce) return <Either pieces={pieces} since={since} all={otherwise} />
  return pieces ? <Pieces pieces={pieces} since={since} onRows={onRows} /> : <Comparing />
}

/** What changed, with all of the code one press away. Where a comparison would show less than that, only all of it. `onRows` as above. */
export const ChangesOrAll = ({before, now, onRows}: {before: string; now: string; onRows?: (rows: number) => void}) => {
  const pieces = useChanges(before, now)
  return pieces === null ? <><p>{texts.tooDifferentSoAll}</p><AllOfIt source={now} onRows={onRows} /></> : <Either pieces={pieces} since={texts.versionYouHave} all={<AllOfIt source={now} onRows={onRows} />} onRows={onRows} />
}
