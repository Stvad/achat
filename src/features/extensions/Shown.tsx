import {Fragment, memo, useEffect, useMemo, useRef, useState, type ClipboardEvent, type ReactNode, type Ref} from 'react'
import {useAsk, type Question} from '@/app/ask'
import type {ExtensionState, StateOfOne} from '@/app/context'
import type {CodePart} from '@/app/extensionPoints'
import {screenHref} from '@/app/route'
import {dropSecondTap} from '@/app/settled'
import type {OwnExtension} from '@/chat/api'
import {everyCharacterOf} from '@/chat/hash'
import {checkSize, inMB, sizeOf} from '../../../shared/codeFile'
import {formatSize} from '../format'
import {useNearView} from '../useNearView'
import {inColours} from '../text/Coloured'
import {plainly} from '../whom'
import {countLines, countUnseen, inBoxes, inMarkedStretches, inStretches, MOST_DRAWN, MOST_MARKS, seen, type Stretch} from './code'
import {partsIn} from './partsIn'
import * as texts from './texts'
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
export const LaterOnly = () => <span className="unseen">. {texts.readsOnlyInSight}</span>

/** All of it is on the page, for searching and copying, too. Of very long code, the browser draws only what's near the screen. Long code scrolls in a box of its own, so that the
 *  buttons below it stay in reach. With `isFolded` it's one press away, with how much it is, and what can't be seen in it is said before that. */
export const Code = memo(({source, title = texts.code, isFolded = false, mayFold = isFolded, onFold}: {source: string; title?: string; isFolded?: boolean; mayFold?: boolean; onFold?: (isOpen: boolean) => void}) => {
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
      <figcaption>{title}, {texts.lines(lines)}{mayFold && `, ${formatSize(size)}`}{unseen > 0 && `. ${texts.invisibleCharacters(unseen)}`}{!isOnPage && `. ${texts.longCode(inMB(size), (Math.round(rows / 1000) * 1000).toLocaleString('en'))}`}{rows > MOST_DRAWN && <LaterOnly />}</figcaption>
      {mayFold && <div className="choices"><button className="chip" aria-expanded={isOpen} onClick={() => {
        setOpen(!isOpen)
        onFold?.(!isOpen)
      }}>{isOpen ? texts.hideCode : texts.showCode}</button></div>}
      {boxes.map((stretches, nth) => (
        <Fragment key={nth}>
          {boxes.length > 1 && <p className="quiet">{texts.part(nth + 1, boxes.length)}</p>}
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

/** What the person says yes to, wherever they turn one on. */
export const Danger = () => (
  <div className="danger">
    <p><b>{texts.danger}</b> {texts.dangerReads}</p>
    <p>{texts.dangerRules}</p>
    <p><b>{texts.dangerTrust}</b></p>
  </div>
)
/** For somebody who said yes to the version before, from the same person. */
export const DangerAsBefore = () => <p><b>{texts.dangerAsBefore}</b> {texts.dangerAsBeforeTrust}</p>
/** The page of a room, for those that it carries. */
export const PANEL = 'extensions'
/** The person's own page, for all that they have. */
export const SCREEN = 'extensions'
/** The page for what a message brings. */
export const LOOK = 'extension'
/** Its address names the message, so it's there again after going back or reloading. No id has a space in it. */
export const lookHref = (roomId: string, eventId: string) => screenHref(LOOK, `${roomId} ${eventId}`)
/** Where the version that's asked about isn't on. They can still have another one on (`isInUse`). */
export const OFF = ['new', 'waiting', 'changed', 'kept', 'off', 'stuck']
/** Of the version that they decided about last, whichever one the chat has. */
export const stateOfTheirs = (state: ExtensionState): StateOfOne => ('theirs' in state ? state.theirs : state)
/** Whether they have it on, in whichever version. */
export const isInUse = (state: ExtensionState) => !OFF.includes(stateOfTheirs(state).kind)
/** For an off on the chat's page or their own. What's off or waits only here runs on their other devices. */
export const offLabelOf = (state: ExtensionState) => (['stuck', 'waiting'].includes(stateOfTheirs(state).kind) ? texts.turnOffOnAll : isInUse(state) ? texts.turnOff : texts.noThanks)
/** What becomes of theirs while the chat has another version, or is getting one. */
export const aboutTheirs = ({kind}: StateOfOne, theirs: keyof typeof texts.stillUsing = 'yours') => (kind === 'new' || kind === 'off' ? texts.offForYou
  : kind === 'waiting' ? texts.yoursIsWaiting
  : ['on', 'own', 'starting'].includes(kind) ? texts.stillUsing[theirs] : texts.theOneYouHave(texts.states[kind]))
/** `isShown` where the version that the chat has is on the page, and `isNext` if that surely comes right after theirs. */
export const statusOf = (state: ExtensionState, {isShown = false, isNext = false} = {}) => {
  if (!('theirs' in state)) return texts.states[state.kind]
  const {kind, theirs} = state
  const isNew = kind === 'changed' && isShown && isNext
  const says = isNew ? texts.newVersion : kind === 'changed' && isShown ? texts.anotherVersion : texts.chatHasAnother
  return `${says} ${aboutTheirs(theirs, isNew ? 'before' : undefined)}`
}


/** `than` is whose the version is that they have. Anybody can give theirs the same name. */
export const FromAnother = ({than}: {than: OwnExtension['from']}) => <p className="error"><b>{texts.fromSomeoneElse}</b> {than ? <><Theirs text={texts.yoursIsFrom(than.name)} /> <small><Theirs text={than.id} /></small></> : texts.yoursIsNotFromThem}</p>

/** Words that aren't achat's. */
export const Claim = ({title, children}: {title: string; children: ReactNode}) => <figure className="claim"><figcaption>{title}</figcaption><blockquote>{children}</blockquote></figure>

/** With `isNext` it takes the focus: what had it is gone, and keys and screen readers go on from here. */
export const Heading = ({isNext = false, children}: {isNext?: boolean; children: ReactNode}) => {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (isNext) heading.current!.focus() }, [isNext])
  return <h3 ref={heading} tabIndex={isNext ? -1 : undefined}>{children}</h3>
}
export const Named = ({name, isNext}: {name: string; isNext?: boolean}) => <Heading isNext={isNext}>{name ? <>“<Theirs text={name} />”</> : texts.noName}</Heading>

/** In rows, about as many as a phone shows. */
const A_SCREEN = 30
/** What there is to read, and below it the buttons, with every warning about whose it is: “Skip to the end” leads there past all the rest. `rows` says how long the code or the
 *  comparison in there is. */
export const ToDecide = ({rows, decision, children}: {rows: number; decision: ReactNode; children: ReactNode}) => {
  const end = useRef<HTMLDivElement>(null)
  return (
    <>
      <div className="to-read">
        {children}
        {rows > A_SCREEN && <div className="then-decide">
          <button className="chip" onClick={event => {
            dropSecondTap(event) // the button that says yes can come right under it
            end.current!.focus()
            end.current!.scrollIntoView()
          }}>{texts.skipToEnd}</button>
        </div>}
      </div>
      <div className="decision" tabIndex={-1} ref={end}>{decision}</div>
    </>
  )
}

/** Its id is on a line of its own, where no name can pass for it. */
export const Whose = ({from, isAdded = false}: {from: OwnExtension['from'] | undefined; isAdded?: boolean}) => from && (
  <>
    <Claim title={from.isChanged ? texts.changedByYou : texts.sentBy}><Theirs text={from.name} /><small><Theirs text={from.id} /></small></Claim>
    {isAdded && !from.isSure && <p className="quiet">{texts.notSure}</p>}
  </>
)

/** `isNewer` if it's on, but the version before it ran here, too. */
export const StillRuns = ({isNewer = false}: {isNewer?: boolean}) => <p className={isNewer ? 'quiet' : undefined}>{isNewer ? texts.beforeCanKeepRunning : texts.canKeepRunning} <button className="chip" onClick={() => location.reload()}>{texts.reopen}</button></p>

export const CodeField = ({source, onChange}: {source: string; onChange: (source: string) => void}) => {
  const [problem, setProblem] = useState('')
  /** A file can take a while to be there. It's for nothing once somebody has gone on without it. */
  const reading = useRef<object | null>(null)
  useEffect(() => () => { reading.current = null }, [])
  const ask = useAsk()
  const mayReplace = async (question: Pick<Question, 'title' | 'yes'>) => !source.trim() || ask({...question, about: [texts.codeIsLost], isForGood: true})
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
      if (isCurrent() && await mayReplace({title: texts.askReplaceCode(plainly(file.name)), yes: texts.replace})) change(code)
    } catch {
      if (isCurrent()) setProblem(texts.unreadableFile)
    }
  }
  return (
    <>
      {isLong ? <Code source={source} title={texts.code} />
        : <label>{texts.code}<textarea rows={6} value={source} onPaste={paste} onChange={event => change(event.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} /></label>}
      {isLong && <p className="quiet">{texts.tooLongToEdit}</p>}
      <div className="choices">
        <label className="chip">{texts.chooseAFile}<input type="file" accept=".js,.mjs,text/javascript" onChange={event => {
          const [file] = event.target.files ?? []
          event.target.value = '' // or the same one couldn't be taken again after a change
          if (file) void read(file)
        }} /></label>
        {isLong && <button className="chip" onClick={() => void mayReplace({title: texts.askStartOver, yes: texts.startOver}).then(yes => { if (yes) change('') })}>{texts.startOver}</button>}
      </div>
      {problem && <p className="error" role="alert">{problem}</p>}
    </>
  )
}

/** About code that's written and not added yet. */
export const NotKept = () => <p className="error" role="alert">{texts.notKept}</p>

/** In place of the button for adding one, as long as it isn't known what waits there. */
export const StillWaiting = ({isUnread, again, set}: {isUnread: boolean; again: () => void; set: (nothing: null) => void}) => {
  const ask = useAsk()
  const forget = async () => { if (await ask({title: texts.askDeleteUnfinished, about: [texts.askDeleteUnfinishedMeans], yes: texts.deleteForGood, no: texts.keepIt, isForGood: true})) set(null) }
  return !isUnread ? <p className="quiet" role="status">{texts.oneMoment}</p> : (
    <div className="asked">
      <p role="alert">{texts.unfinished}</p>
      <div className="choices">
        <button className="chip" onClick={again}>{texts.tryAgain}</button>
        <button className="chip" onClick={() => void forget()}>{texts.deleteIt}</button>
      </div>
    </div>
  )
}

/** What the extension did wrong, if anything. */
export const Notes = ({state}: {state: ExtensionState}) => {
  if (state.kind === 'failed' || state.kind === 'broken') return <Claim title={texts.whatWentWrong}><Theirs text={state.why.slice(0, MOST_OF_ERROR)} /></Claim>
  if (state.kind !== 'on' || !state.problems.length) return null
  return <Claim title={texts.whatDoesNotWork}>{state.problems.map(problem => <p key={problem}><Theirs text={problem} /></p>)}</Claim>
}

export const SafeStart = ({safe}: {safe: boolean}) => (safe
  ? <>{texts.startedWithout} <a href="/">{texts.startWith}</a></>
  : <>{texts.doesNotWork} <a href="/?safe">{texts.startWithout}</a></>)
