// What Claude says about a pull request in the chat.
import {quote, readable} from './words'
import type {Changes, Pull} from './github'
import type {Run} from './runs'
import {REPOSITORY} from './settings'
import {approverOf, sensitiveParts} from './touched'

const MAX_SECTION = 1200

/** `look`: the checks passed, but that says too little for a ✅ in the chat to be enough. `running`: a ✅
 *  can be given already, and `approved`: there is one. */
export type Outcome = 'passed' | 'look' | 'failed' | 'conflict' | 'running' | 'approved'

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

export const partsOf = ({title, body}: Pull) => ({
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

/** What to do with one that no ✅ can merge. */
export const readAndMerge = (button: string | null | undefined): string =>
  button ? `The owner merges it with their fingerprint: ${button}` : 'Somebody has to read it and merge it from the owner’s computer.'

/** A message that can't be approved, or no longer. `words`: what it quotes, if anything. */
export const around = (number: number, words: string, headline: string, ...more: string[]): string =>
  [words ? `${headline}\n${words}` : headline, ...more, linkTo(number)].join('\n\n')
/** The same about a pull request that nobody has read about here, or may not have: its title is enough to know which one it is. */
export const brief = (pull: Pull, headline: string, ...more: string[]): string => around(pull.number, quote(titleOf(pull)), headline, ...more)

/** Only quoted lines are the pull request's words, wherever they stand. `next`: what to do about one that
 *  can't go in, if we know better than to ask its session. `button`: where the owner can merge it with a
 *  passkey, if there. */
export const describe = (pull: Pull, run: Run | null, changes: Changes | null, outcome: Outcome, reasons: string[], {next, button}: {next?: string; button?: string | null} = {}): string => {
  const session = sessionOf(pull, run)
  const ask = (what: string, otherwise: string) => next ?? (session ? `Open the session (${session}) and ask ${what}.` : `Whoever made it has to ${otherwise}.`)
  if (outcome === 'failed' || outcome === 'conflict') {
    const [why, whatNow] = outcome === 'failed' ? ['its checks failed', ask('for a fix', 'fix it')]
      : ['it doesn’t fit with other changes made since', ask('to bring it up to date', 'bring it up to date')]
    return brief(pull, `The pull request can’t go in: ${why}.`, whatNow)
  }
  const size = !changes ? '' : changes.complete ? `${changes.count} ${changes.count === 1 ? 'file' : 'files'}, +${sum(changes, 'added')} −${sum(changes, 'removed')} lines.\n` : '300 files or more.\n'
  const [who, because] = [changes && approverOf(changes) === 'owner' ? 'the owner' : 'an admin', reasons.join(', and because ')]
  const [headline, whatNow] =
    outcome === 'approved' ? ['The pull request is ready for review.', 'There’s a ✅. Its checks are still running, and I’ll merge it as soon as they pass. To stop that, take the ✅ back or write something here.']
      : outcome === 'running' ? ['The pull request is ready for review.', `Its checks are still running, but ${who} can put a ✅ on this message already, and I’ll merge it as soon as they pass. It needs a ✅ because ${because}.`]
      : outcome === 'look' && changes?.complete && !changes.isOnPage ? ['The pull request can’t be approved yet.', `The checks passed, but merging it changes something that its page on GitHub may not show, so nobody can approve it like this. ${ask('to merge the newest main branch into it', 'merge the newest main branch into it')}`]
      : outcome === 'look' ? ['The pull request is ready for review.', `The checks passed, but a ✅ can’t merge it, because it changes ${changes?.complete ? sensitiveParts(changes).join('; ') : 'too many files to list'}. ${readAndMerge(button)}`]
      : reasons.length ? ['The pull request is ready for review.', `The checks passed. It waits for ${who} to put a ✅ on this message, because ${because}.${button ? ` Or the owner merges it with their fingerprint: ${button}` : ''}`]
      : ['The pull request is ready. It merges by itself.', 'The checks passed. It needs no ✅, because the owner asked for it and it changes nothing that needs a second look.']
  return [`${headline} It says:\n${shownWordsOf(pull)}`, `${size}${linkTo(pull.number)}`, whatNow].join('\n\n')
}
