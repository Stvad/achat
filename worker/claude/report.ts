// What Claude says about a pull request in the chat.
import {quote, readable} from './words'
import type {Changes, Pull} from './github'
import type {Run} from './runs'
import {REPOSITORY} from './settings'
import {approverOf} from './touched'

const MAX_SECTION = 1200

/** `look`: the checks passed, but that says too little for a ✅ in the chat to be enough. */
export type Outcome = 'passed' | 'look' | 'failed' | 'conflict'

/** How every message begins that a ✅ may be put on. */
export const READY = 'The pull request is ready'

export const linkTo = (number: number) => `https://github.com/${REPOSITORY}/pull/${number}`

const sum = ({files}: Changes, key: 'added' | 'removed') => files.reduce((total, file) => total + file[key], 0)
const withoutComments = (body: string) => body.replaceAll('\r', '').replace(/<!--[^]*?(-->|$)/g, '')

/** The text under a heading of the description, without pictures and hidden comments. Without a heading,
 *  what comes before the first. */
const sectionOf = (body: string, heading?: string): string => {
  const [beginning, ...sections] = withoutComments(body).split(/^## +/m)
  const section = heading === undefined ? `\n${beginning}` : sections.find(text => text.split('\n', 1)[0].trim().toLowerCase() === heading.toLowerCase())
  const text = section?.slice(section.indexOf('\n') + 1).replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim() ?? ''
  return text.length > MAX_SECTION ? `${text.slice(0, MAX_SECTION)} …` : text
}

const partsOf = ({title, body}: Pull) => ({
  title, changed: sectionOf(body, 'What changed') || sectionOf(body) || '(nothing about what changed)', untested: sectionOf(body, 'Not tested') || '(it doesn’t say)',
})
/** Begins with something that needs a line of its own: a list, code, a quote, a table or a heading. */
const BLOCK = /^([-*+]\s|\d+[.)]\s|`{3}|[>|#])/
/** A title is only a title: it can't begin a block that takes in what comes after it. */
const titleOf = ({title}: Pull) => (BLOCK.test(readable(title).trimStart()) ? `Title: ${title.replace(/\s+/g, ' ')}` : readable(title))
/** What a pull request says about itself, as somebody else's words. Whoever approves it goes by this. */
const shownWordsOf = (pull: Pull): string => {
  const {changed, untested} = partsOf(pull)
  return quote([titleOf(pull), readable(changed), `Not tested:${BLOCK.test(untested) ? '\n' : ' '}${readable(untested)}`].join('\n\n'))
}
/** The same, to compare with what an earlier message was about. If this one changes, all of those are outdated. */
export const wordsOf = (pull: Pull): string => {
  const {title, changed, untested} = partsOf(pull)
  return quote([title, changed, `Not tested: ${untested}`].join('\n\n'))
}

/** For a pull request without a request, whoever made it may have said where. */
const sessionOf = ({body}: Pull, run: Run | null): string | null =>
  run ? run.session_url : /https:\/\/claude\.ai\/code\/session_\w{1,64}\b/.exec(withoutComments(body))?.[0] ?? null

/** What happened comes first, then what the change is, and at the end what to do about it and why. Only quoted
 *  lines are the pull request's words, wherever they stand. `next`: what to do about one that can't go in, if
 *  we know better than to ask its session. */
export const describe = (pull: Pull, run: Run | null, changes: Changes | null, outcome: Outcome, reasons: string[], next?: string): string => {
  const link = linkTo(pull.number)
  if (outcome === 'failed' || outcome === 'conflict') {
    const [problem, what, otherwise] = outcome === 'failed' ? ['its checks failed', 'for a fix', 'fix it'] : ['it doesn’t fit with other changes made since', 'to bring it up to date', 'bring it up to date']
    const session = sessionOf(pull, run)
    // Nobody can approve it, so its title is enough to know which one it is.
    return [
      `The pull request can’t go in: ${problem}.\n${quote(titleOf(pull))}`,
      next ?? (session ? `Open the session (${session}) and ask ${what}.` : `Whoever made it has to ${otherwise}.`),
      link,
    ].join('\n\n')
  }
  const size = !changes ? '' : changes.complete ? `${changes.count} ${changes.count === 1 ? 'file' : 'files'}, +${sum(changes, 'added')} −${sum(changes, 'removed')} lines.\n` : '300 files or more.\n'
  const mergesItself = outcome === 'passed' && !reasons.length
  return [
    `${mergesItself ? `${READY}. It merges by itself.` : `${READY} for review.`} It says:\n${shownWordsOf(pull)}`,
    `${size}${link}`,
    outcome === 'look' ? 'The checks passed, but a ✅ here can’t merge it. Somebody has to read it and merge it from the owner’s computer, because it changes how it’s deployed or what others’ code it runs, files I have no rule for, or too many to list.'
      : mergesItself ? 'The checks passed. It needs no ✅, because the owner asked for it and it changes nothing that needs a second look.'
      : `The checks passed. It waits for ${changes && approverOf(changes) === 'owner' ? 'the owner' : 'an admin'} to put a ✅ on this message, because ${reasons.join(', and because ')}.`,
  ].join('\n\n')
}
