// What Claude says about a pull request in the chat.
import {notToTurnOn} from '../../shared/extension'
import {quote, readable} from './words'
import type {Changes, Pull} from './github'
import type {Run} from './runs'
import {ENGINE_BRANCH, REPOSITORY} from './settings'
import {whyNoButton} from './touched'

const MAX_SECTION = 1200
/** Why the owner has to agree. Enough for most updates. With very many packages the last reasons are cut, and it says so. */
const MAX_REASONS = 6000

/** `running`: the owner can approve it already, and `approved`: they have. */
export type Outcome = 'passed' | 'failed' | 'conflict' | 'running' | 'approved'

export const linkTo = (number: number) => `https://github.com/${REPOSITORY}/pull/${number}`

const sum = ({files}: Changes, key: 'added' | 'removed') => files.reduce((total, file) => total + file[key], 0)
/** What begins a block of code, or could end it. */
const FENCE = /^( {0,3})(`{3,}(?=[^`]*$)|~{3,})([^]*)$/

const linesOf = (body: string) => body.replace(/\r\n?/g, '\n').split('\n')
/** Which lines of the description are under this heading, wherever there is one, or without a heading before the
 *  first. It goes on where GitHub may not show the next heading as one, such as in code. */
const isUnder = (body: string, heading?: string): ('words' | 'heading' | false)[] => {
  let [isIn, code, isClear] = [!heading, '', true]
  return linesOf(body).map(line => {
    const [, indent, fence, more = ''] = FENCE.exec(line) ?? []
    if (code) {
      if (fence?.startsWith(code) && /^[ \t]*$/.test(more)) code = ''
      return isIn && 'words'
    }
    // In a list or not, and where HTML ends: only a whole reader of Markdown could tell what's a heading after that.
    if (indent || /^ {0,3}<[a-z!?/]/i.test(line)) isClear = false
    else if (fence && isClear) code = fence
    const title = /^ {0,3}#{1,6}\s+([^]*)$/.exec(line)?.[1].replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase()
    const isHeading = heading !== undefined && !!title?.includes(heading)
    if (isHeading) isIn = true
    else if (isClear && line.startsWith('## ')) isIn = false
    return isIn && (isHeading && title === heading ? 'heading' : 'words')
  })
}

export interface Parts {
  title: string
  /** For an update of the engine, it begins with what the description says before its first heading: whether the
   *  owner has to agree, and why. */
  changed: string
  untested: string
  /** The description has something that isn't in these. */
  hasMore: boolean
}
export const partsOf = ({title, body, branch}: Pick<Pull, 'title' | 'body' | 'branch'>): Parts => {
  const lines = linesOf(body)
  const textOf = (under: ReturnType<typeof isUnder>) => lines.filter((_, i) => under[i] === 'words').join('\n').trim()
  const short = (text: string, most = MAX_SECTION) => (text.length > most ? `${text.slice(0, most).replace(/[\uD800-\uDBFF]$/, '')} …` : text) // not half a character
  const [named, not] = [isUnder(body, 'what changed'), isUnder(body, 'not tested')]
  const start = isUnder(body)
  const what = textOf(named) ? named : start
  const first = branch === ENGINE_BRANCH && what !== start ? start : []
  const [reasons, changed, untested] = [textOf(first), textOf(what), textOf(not)]
  const shown = [short(reasons, MAX_REASONS), short(changed), short(untested)]
  return {
    title, changed: shown.slice(0, 2).filter(Boolean).join('\n\n') || '(nothing about what changed)', untested: shown[2] || '(it doesn’t say)',
    hasMore: shown.join() !== [reasons, changed, untested].join() || lines.some((line, i) => line.trim() && !first[i] && !what[i] && !not[i] && !named[i]),
  }
}
/** Begins with something that needs a line of its own: a list, code, a quote, a table or a heading. */
const BLOCK = /^([-*+]\s|\d+[.)]\s|`{3}|[>|#])/
/** A title is only a title: it can't begin a block that takes in what comes after it. */
const titleOf = ({title}: Pull) => (BLOCK.test(readable(title).trimStart()) ? `Title: ${title.replace(/\s+/g, ' ')}` : readable(title))
/** What a pull request says about itself, as somebody else's words. Whoever approves it goes by this. Anybody can have
 *  written it, so achat has to offer no extension from it: only an answer says who is behind one (`behindIt`). */
const shownWordsOf = (pull: Pull): string => {
  const {changed, untested} = partsOf(pull)
  return notToTurnOn(quote([titleOf(pull), readable(changed), `Not tested:${BLOCK.test(untested) ? '\n' : ' '}${readable(untested)}`].join('\n\n')))
}
/** All that it says about itself, shown or not, to compare with what an earlier message was about. If any of it
 *  changes, all of those are outdated. */
export const wordsOf = ({title, body}: Pull): string => `${title}\n${linesOf(body).join('\n').trim()}`

/** For a pull request without a request, whoever made it may have said where. Not for an update of the engine: its
 *  description has titles of commits by others. */
const sessionOf = ({body, branch}: Pull, run: Run | null): string | null =>
  run ? run.session_url : branch === ENGINE_BRANCH ? null : /https:\/\/claude\.ai\/code\/session_\w{1,64}\b/.exec(body)?.[0] ?? null

/** How it's merged. `button`: where the owner can do it with a passkey, if there. */
export const readAndMerge = (button: string | null | undefined): string =>
  button ? `The owner merges it with their fingerprint: ${button}` : 'Somebody has to read it and merge it from the owner’s computer.'

/** A message that can't be approved, or no longer. `words`: what it quotes, if anything. */
export const around = (number: number, words: string, headline: string, ...more: string[]): string =>
  [words ? `${headline}\n${words}` : headline, ...more, linkTo(number)].join('\n\n')
/** The same with its title, for when there's nothing else to say which one it is. */
export const brief = (pull: Pull, headline: string, ...more: string[]): string => around(pull.number, quote(titleOf(pull)), headline, ...more)

/** Headline of the message about a pull request that asks for nothing now. It's changed without a sound, so it promises none. */
export const notReady = (why: string): string => `Not ready for review right now: ${why.replace(/\.$/, '')}. This message says so when it’s ready.`

const ownerOf = (pull: Pull, run: Run | null) => {
  const session = sessionOf(pull, run)
  return (what: string, otherwise: string) => (session ? `Open the session (${session}) and ask ${what}.` : `Whoever made it has to ${otherwise}.`)
}
/** What somebody has to do before anybody can approve it, though its checks passed. Null if nothing. */
export const whatIsMissing = (pull: Pull, run: Run | null, changes: Changes | null): string | null =>
  changes?.complete && !changes.isOnPage ? `Merging it changes something that its page on GitHub may not show, so nobody can approve it like this. ${ownerOf(pull, run)('to merge the newest main branch into it', 'merge the newest main branch into it')}` : null

/** Only quoted lines are the pull request's words, wherever they stand. `next`: what to do about one that
 *  can't go in, if we know better than to ask its session. `button`: as above. `device`: on which the owner has approved it. */
export const describe = (pull: Pull, run: Run | null, changes: Changes | null, outcome: Outcome, reasons: string[], {next, button, device}: {next?: string; button?: string | null; device?: string | null} = {}): string => {
  const ask = (what: string, otherwise: string) => next ?? ownerOf(pull, run)(what, otherwise)
  if (outcome === 'failed' || outcome === 'conflict') {
    const [why, whatNow] = outcome === 'failed' ? ['its checks failed', ask('for a fix', 'fix it')]
      : ['it doesn’t fit with other changes made since', ask('to bring it up to date', 'bring it up to date')]
    return brief(pull, `The pull request can’t go in: ${why}.`, whatNow)
  }
  const size = !changes ? '' : changes.complete ? `${changes.count} ${changes.count === 1 ? 'file' : 'files'}, +${sum(changes, 'added')} −${sum(changes, 'removed')} lines.\n` : '300 files or more.\n'
  const whoRead = pull.branch === ENGINE_BRANCH ? 'Whether a session has read this commit is in the comments on GitHub. ' : ''
  const missing = whatIsMissing(pull, run, changes)
  const [because, problem] = [reasons.join(', and because '), changes && whyNoButton(changes)]
  const [headline, whatNow] =
    outcome === 'approved' ? ['The pull request is ready for review.', `The owner approved it with their passkey on ${device}. Its checks are still running, and I’ll merge it as soon as they pass. To stop that, write something here.`]
      : outcome === 'running' ? ['The pull request is ready for review.', `Its checks are still running. It needs the owner’s approval, because ${because}. The owner can approve it now with their fingerprint, and I’ll merge it once the checks pass: ${button}`]
      : missing ? ['The pull request can’t be approved yet.', `The checks passed. ${missing}`]
      : reasons.length ? ['The pull request is ready for review.', `The checks passed. It needs the owner’s approval, because ${because}. ${whoRead}${problem ?? readAndMerge(button)}`]
      : ['The pull request is ready. It merges by itself.', 'The checks passed. It needs no approval, because the owner asked for it and it changes nothing that needs a second look.']
  return [`${headline} It says:\n${shownWordsOf(pull)}`, `${size}${partsOf(pull).hasMore ? 'Its description says more than this:\n' : ''}${linkTo(pull.number)}`, whatNow].join('\n\n')
}
