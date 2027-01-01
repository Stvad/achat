import type {Route} from '@/app/route'
import {fitsPlain} from '@/chat/words'
import {messageWith} from '../../../shared/extension'
import {MOST_CODE, MOST_READ} from '../../../shared/workshop'

/** A file of achat's, and not what an extension draws, which can have any names. Vite's server for development draws ours, too. */
const isOwn = ({href}: CSSStyleSheet) => !!href || import.meta.env.DEV
/** The names in achat's own stylesheets. Each is in only one of them, so they say where something is made. */
export const ownNames = (sheets: Iterable<CSSStyleSheet> = [...document.styleSheets].filter(isOwn)): ReadonlySet<string> =>
  new Set([...sheets].flatMap(sheet => [...sheet.cssRules].flatMap(rule => [...rule.cssText.matchAll(/\.([a-z][a-z0-9-]*)/g)].map(([, name]) => name))))
const MOST_STEPS = 9
/** An extension can make elements of any name, which says anything. Those of HTML have no hyphen. */
const isKnown = (element: Element) => element.localName === 'svg' || (element instanceof HTMLElement && !(element instanceof HTMLUnknownElement) && !element.localName.includes('-'))
const kindOf = (element: Element) => (isKnown(element) ? element.localName : 'element')

/** What someone pointed at, by the names of the elements around it, and the ids of achat's own `actions`: in a menu, one looks like the other. Nothing
 *  that's written there, not even in labels. */
export const placeOf = (element: Element, known: ReadonlySet<string>, actions: ReadonlySet<string>): string => {
  const steps: string[] = []
  for (let at: Element | null = element.closest('svg') ?? element; at && at !== document.body && steps.length < MOST_STEPS; at = at.parentElement) {
    const names = [...at.classList].filter(name => known.has(name)).map(name => `.${name}`).join('')
    const action = at.getAttribute('data-action')
    const id = action !== null && actions.has(action) ? `[data-action=${action}]` : ''
    // Those without a name say little, except for what it is.
    if (names || id || !steps.length) steps.unshift(`${kindOf(at)}${names}${id}`)
  }
  return steps.join(' > ')
}

/** Which page it was on, without what it was about. `known` are the ids of all pages: an address can say anything. */
export const pageOf = ({roomId, threadId, panel, screen}: Route, known: ReadonlySet<string>): string => [
  roomId === null ? 'the list of conversations' : threadId === null ? 'a conversation' : 'a thread',
  panel && known.has(panel) && `its page “${panel}”`, screen && known.has(screen) && `the page “${screen}”`,
].filter(Boolean).join(', ')

export type For = 'me' | 'room' | 'everyone'
const WHO: Record<For, string> = {me: 'only for me', room: 'for one conversation', everyone: 'for everyone'}

export interface Wish {
  words: string
  whom: For
  place: string
  page: string
}

/** Exactly what is sent. The person sees it before. What's most important comes first, because a long message gets cut.
 *  Claude's side goes by “Answer with an extension” (worker/claude/task-prompt.md). */
export const requestFor = ({words, whom, place, page}: Wish, version: string): string => [
  `@Claude Please change this ${WHO[whom]}.${whom === 'everyone' ? '' : ' Answer with an extension.'}`,
  `I pointed at \`${place}\` in ${page}, in version ${version} of achat.`,
  words.trim(),
].join('\n\n')

/** The same for an extension that a conversation has. Claude's side goes by the first sentence, and takes nothing in the code for the
 *  person's words. The code comes last, because a long message gets cut. With `source`, it's too long for that, and goes as a file beside the words. */
export const suggestionFor = ({words, source}: {words: string; source: string}): {text: string; source?: string} => {
  const text = `@Claude Please change this extension of a conversation. Answer with an extension.\n\n${words.trim()}`
  const whole = source.trimEnd().length > MOST_CODE ? null : messageWith(source, `${text}\n\n`)
  return whole !== null && isReadWhole(whole) ? {text: whole} : {text, source}
}
/** Whether Claude gets all of it. */
export const isReadWhole = (text: string): boolean => text.length <= MOST_READ && fitsPlain(text)
