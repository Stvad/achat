import {Fragment, memo, useEffect, useMemo, useRef, useState, type ClipboardEvent, type ReactNode, type Ref} from 'react'
import {useAsk, type Question} from '@/app/ask'
import type {ExtensionState} from '@/app/context'
import type {CodePart} from '@/app/extensionPoints'
import type {OwnExtension} from '@/chat/api'
import {everyCharacterOf} from '@/chat/hash'
import {checkSize, inMB, sizeOf} from '../../../shared/codeFile'
import {formatSize} from '../format'
import {useNearView} from '../useNearView'
import {inColours} from '../text/Coloured'
import {plainly} from '../whom'
import {countLines, countUnseen, inBoxes, inMarkedStretches, inStretches, MOST_DRAWN, MOST_MARKS, seen, type Stretch} from './code'
import {partsIn} from './partsIn'
import {MOST_COLOURED, useColours} from './useColours'

/** Something written by whoever wrote the extension. Never in achat's own words, which it could imitate. */
export const Theirs = ({text}: {text: string}) => seen(text).map((part, i) => (typeof part === 'string' ? part : <mark key={i} data-is={part.is}>{part.name}{part.endsLine && '\n'}</mark>))
const MOST_OF_ERROR = 300
const NO_COLOURS: readonly CodePart[] = []
/** In characters. With more, a text box takes too long for each letter. */
const MOST_TO_TYPE = 1_000_000

const Box = ({stretch: {text, rows, goesOn, blank}, box, children}: {stretch: Stretch; box?: Ref<HTMLSpanElement>; children: ReactNode}) => (
  <span ref={box} className="stretch" data-goes-on={goesOn || undefined} style={{containIntrinsicBlockSize: `auto ${rows}lh`}}>{blank ? <mark data-is={text}>{blank}</mark> : children}</span>
)
/** Gets its colours once it comes near the screen, and with `isMarkedLater` also the marks for its characters that can't be seen. Until then these are on the page as
 *  they are, like everything else. It stays so afterwards, or what somebody has selected would be lost, as it is if they select before the colours are there. */
const Later = ({stretch, parts, hasUnseen, isMarkedLater}: {stretch: Stretch; parts: readonly CodePart[]; hasUnseen: boolean; isMarkedLater: boolean}) => {
  const [box, isNear] = useNearView<HTMLSpanElement>()
  const showsUnseen = hasUnseen && (isNear || !isMarkedLater)
  return <Box stretch={stretch} box={box}>{inColours(stretch.text, isNear ? parts : NO_COLOURS, showsUnseen ? text => <Theirs text={text} /> : undefined)}</Box>
}
/** Each stretch is a box, and browsers put a line end between two boxes. In the middle of a line that would be other code. Marks are copied as what they stand for. */
const copyAsItIs = (event: ClipboardEvent<HTMLPreElement>) => {
  const chosen = getSelection()
  const range = chosen?.rangeCount === 1 ? chosen.getRangeAt(0) : null
  if (!range || !event.currentTarget.contains(range.commonAncestorContainer)) return
  const copied = range.cloneContents()
  copied.querySelectorAll<HTMLElement>('mark[data-is]').forEach(mark => { mark.textContent = mark.dataset.is! })
  event.clipboardData.setData('text/plain', copied.textContent)
  event.preventDefault()
}

/** For what the browser draws only once it's near the screen. */
export const LaterOnly = () => <span className="unseen">. A screen reader reads only what’s in sight there, so scroll on for the rest</span>

export const inLines = (n: number) => `${n.toLocaleString('en')} ${n === 1 ? 'line' : 'lines'}`

/** All of it is on the page, for searching and copying, too. Of very long code, the browser draws only what's near the screen. Long code scrolls in a box of its own, so that the
 *  buttons below it stay in reach. With `isFolded` it's one press away, with how much it is, and what can't be seen in it is said before that. */
export const Code = memo(({source, title = 'All of its code', isFolded = false, mayFold = isFolded}: {source: string; title?: string; isFolded?: boolean; mayFold?: boolean}) => {
  const [isOpen, setOpen] = useState(!isFolded)
  const {unseen, lines, size} = useMemo(() => ({unseen: countUnseen(source), lines: countLines(source), size: sizeOf(source)}), [source])
  const isMarkedLater = unseen > MOST_MARKS
  const {isOnPage, rows, boxes} = useMemo(() => (isOpen ? inBoxes(isMarkedLater ? inMarkedStretches(source) : inStretches(source)) : NOT_SHOWN), [source, isOpen, isMarkedLater])
  const isLater = isMarkedLater || source.length <= MOST_COLOURED
  const found = useColours(isOpen ? source : null)
  const colours = useMemo(() => partsIn(boxes.flat().map(({text}) => text.length), found), [boxes, found])
  let nthOfAll = 0
  return (
    <figure>
      <figcaption>{title}, {inLines(lines)}{mayFold && `, ${formatSize(size)}`}{unseen > 0 && `. ${unseen === 1 ? 'One character' : `${unseen.toLocaleString('en')} characters`} in it can’t be seen, and ${unseen === 1 ? 'is' : 'are'} shown by ${unseen === 1 ? 'its number' : 'their numbers'}`}{!isOnPage && `. It has ${inMB(size)} and takes about ${(Math.round(rows / 1000) * 1000).toLocaleString('en')} rows on a phone: scroll in it to see all of it`}{rows > MOST_DRAWN && <LaterOnly />}</figcaption>
      {mayFold && <div className="choices"><button className="chip" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>{isOpen ? 'Hide its code' : 'Show its code'}</button></div>}
      {boxes.map((stretches, nth) => (
        <Fragment key={nth}>
          {boxes.length > 1 && <p className="quiet">Part {nth + 1} of {boxes.length}</p>}
          <pre onCopy={copyAsItIs} className={['coloured', !isOnPage && 'in-box', rows > MOST_DRAWN && 'drawn-later'].filter(Boolean).join(' ')} tabIndex={isOnPage ? undefined : 0}>
            {stretches.map((stretch, i) => {
              const parts = colours[nthOfAll++]
              return isLater ? <Later key={i} stretch={stretch} parts={parts} hasUnseen={unseen > 0} isMarkedLater={isMarkedLater} /> : <Box key={i} stretch={stretch}>{unseen ? <Theirs text={stretch.text} /> : stretch.text}</Box>
            })}
          </pre>
        </Fragment>
      ))}
    </figure>
  )
})
const NOT_SHOWN: ReturnType<typeof inBoxes> = {isOnPage: true, rows: 0, boxes: []}

export const WORDS = {
  new: 'Off, until you turn it on.',
  off: 'Off.',
  stuck: 'Off, because achat got stuck while it was running.',
  safe: 'Off for now, because achat was started without extensions.',
  slow: 'Off until achat starts again, because it took too long.',
  broken: 'Off until achat starts again, because something it shows couldn’t be drawn.',
  failed: 'On, but it couldn’t be started.',
  starting: 'Starting…',
  missing: 'On, but its code hasn’t arrived on this device yet.',
  lost: 'On, but the server has lost its code. If one of your other devices has it, open achat there, and it comes back by itself. If not, get it again from where you had it.',
  on: 'On.',
  own: 'On, as the one that’s only yours. They’re the same, so only that one runs.',
}
/** What the person says yes to, wherever they turn one on. */
export const Danger = () => (
  <div className="danger">
    <p><b>This code can do everything that you can do in achat:</b> read all of your chats and what you type, also what you don’t send, pass it on, and write as you. That’s so on all of your devices.</p>
    <p>achat’s rules, such as that it sends only when you tap something, keep honest code honest. They don’t stop code that means harm, and turning it off doesn’t undo what it did.</p>
    <p><b>Only turn on code by someone you’d trust with all of your chats, and with your name.</b></p>
  </div>
)
/** For somebody who said yes to the version before, from the same person. */
export const DangerAsBefore = () => <p><b>Like the one you have, it can do everything that you can do in achat.</b> Only take it from someone you’d trust with all of your chats, and with your name.</p>
/** The page of a room, for those that it carries. */
export const PANEL = 'extensions'
/** Where the version that's asked about isn't on. They can still have another one on (`isInUse`). */
export const OFF = ['new', 'changed', 'kept', 'off', 'stuck']
/** Whether they have it on, in whichever version. */
export const isInUse = (state: ExtensionState) => !OFF.includes('theirs' in state ? state.theirs.kind : state.kind)
/** `isShown` where the version that the chat has is on the page, and `isNext` if that surely comes right after theirs. */
export const statusOf = (state: ExtensionState, {isShown = false, isNext = false} = {}) => {
  if (!('theirs' in state)) return WORDS[state.kind]
  const {kind, theirs} = state
  const isNew = kind === 'changed' && isShown && isNext
  const says = isNew ? 'New version.' : kind === 'changed' && isShown ? 'This is another version.' : 'The chat has another version.'
  if (OFF.includes(theirs.kind)) return `${says} It’s off for you.`
  if (!['on', 'own', 'starting'].includes(theirs.kind)) return `${says} The one you have: ${WORDS[theirs.kind]}`
  return `${says} You’re still using ${isNew ? 'the one before' : 'yours'}.`
}

/** Words that aren't achat's. */
export const Claim = ({title, children}: {title: string; children: ReactNode}) => <figure className="claim"><figcaption>{title}</figcaption><blockquote>{children}</blockquote></figure>

/** With `isNext` it takes the focus: what had it is gone, and keys and screen readers go on from here. */
export const Heading = ({isNext = false, children}: {isNext?: boolean; children: ReactNode}) => {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (isNext) heading.current!.focus() }, [isNext])
  return <h3 ref={heading} tabIndex={isNext ? -1 : undefined}>{children}</h3>
}
export const Named = ({name, isNext}: {name: string; isNext?: boolean}) => <Heading isNext={isNext}>{name ? <>“<Theirs text={name} />”</> : 'An extension without a name'}</Heading>

/** Its id is on a line of its own, where no name can pass for it. */
export const Whose = ({from, isAdded = false}: {from: OwnExtension['from'] | undefined; isAdded?: boolean}) => from && (
  <>
    <Claim title={from.isChanged ? 'You changed what was in a message of' : 'From a message of'}><Theirs text={from.name} /><small><Theirs text={from.id} /></small></Claim>
    {isAdded && !from.isSure && <p className="quiet">achat couldn’t tell whether they really sent it.</p>}
  </>
)

/** `isNewer` if it's on, but the version before it ran here, too. */
export const StillRuns = ({isNewer = false}: {isNewer?: boolean}) => <p className={isNewer ? 'quiet' : undefined}>What {isNewer ? 'the version before' : 'it'} started, such as a timer, can go on until achat is opened again. <button className="chip" onClick={() => location.reload()}>Open again now</button></p>

export const NO_CODE = 'Its code hasn’t arrived on this device yet.'
export const NO_NAME = 'This has no name. An extension begins with a comment that has its @name and @description.'
export const CodeField = ({source, onChange}: {source: string; onChange: (source: string) => void}) => {
  const [problem, setProblem] = useState('')
  /** A file can take a while to be there. It's for nothing once somebody has gone on without it. */
  const reading = useRef<object | null>(null)
  useEffect(() => () => { reading.current = null }, [])
  const ask = useAsk()
  const mayReplace = async (question: Pick<Question, 'title' | 'yes'>) => !source.trim() || ask({...question, about: ['What’s here now is lost then.'], isForGood: true})
  const change = (next: string) => {
    reading.current = null
    setProblem('')
    onChange(next)
  }
  const isLong = source.length > MOST_TO_TYPE
  const paste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const [pasted, {value, selectionStart, selectionEnd}] = [event.clipboardData.getData('text/plain'), event.currentTarget] // its `value` counts line ends as it does
    if (pasted.length <= MOST_TO_TYPE) return
    event.preventDefault()
    change(value.slice(0, selectionStart) + pasted + value.slice(selectionEnd))
  }
  const read = async (file: File) => {
    const now = reading.current = {}
    const isCurrent = () => reading.current === now
    try {
      checkSize(file)
    } catch (why) {
      return setProblem((why as Error).message)
    }
    try {
      const code = everyCharacterOf(new Uint8Array(await file.arrayBuffer()))
      if (isCurrent() && await mayReplace({title: `Replace the code here with “${plainly(file.name)}”?`, yes: 'Replace it'})) change(code)
    } catch {
      if (isCurrent()) setProblem('This file couldn’t be read. It has to be text, in UTF-8.')
    }
  }
  return (
    <>
      {isLong ? <Code source={source} title="Its code" />
        : <label>Its code<textarea rows={6} value={source} onPaste={paste} onChange={event => change(event.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} /></label>}
      {isLong && <p className="quiet">That’s too long for changing it here. Change it in an editor, and take the file.</p>}
      <div className="choices">
        <label className="chip">Take it from a file<input type="file" accept=".js,.mjs,text/javascript" onChange={event => {
          const [file] = event.target.files ?? []
          event.target.value = '' // or the same one couldn't be taken again after a change
          if (file) void read(file)
        }} /></label>
        {isLong && <button className="chip" onClick={() => void mayReplace({title: 'Delete this code and begin anew?', yes: 'Begin anew'}).then(yes => { if (yes) change('') })}>Begin anew</button>}
      </div>
      {problem && <p className="error" role="alert">{problem}</p>}
    </>
  )
}

/** About code that's written and not added yet. */
export const NotKept = () => <p className="error" role="alert">This code isn’t kept on this device, which may be full. Add it or copy it before you close achat.</p>

/** In place of the button for adding one, as long as it isn't known what waits there. */
export const StillWaiting = ({isUnread, again, set}: {isUnread: boolean; again: () => void; set: (nothing: null) => void}) => {
  const ask = useAsk()
  const forget = async () => { if (await ask({title: 'Forget the code that you haven’t added yet?', about: ['achat can’t read it at the moment, so it can’t show you what it is. It’s lost for good then.'], yes: 'Forget it', isForGood: true})) set(null) }
  return !isUnread ? <p className="quiet" role="status">One moment…</p> : (
    <div className="asked">
      <p role="alert">You have code here that you haven’t added yet, and achat can’t read it from this device at the moment.</p>
      <div className="choices">
        <button className="chip" onClick={again}>Try again</button>
        <button className="chip" onClick={() => void forget()}>Forget it</button>
      </div>
    </div>
  )
}

/** What the extension did wrong, if anything. */
export const Notes = ({state}: {state: ExtensionState}) => {
  if (state.kind === 'failed' || state.kind === 'broken') return <Claim title="What went wrong"><Theirs text={state.why.slice(0, MOST_OF_ERROR)} /></Claim>
  if (state.kind !== 'on' || !state.problems.length) return null
  return <Claim title="What has no effect">{state.problems.map(problem => <p key={problem}><Theirs text={problem} /></p>)}</Claim>
}

export const SafeStart = ({safe}: {safe: boolean}) => (safe
  ? <>achat was started without extensions. <a href="/">Start it with them</a></>
  : <>If achat doesn’t work any more: <a href="/?safe">start it without any extensions</a></>)
