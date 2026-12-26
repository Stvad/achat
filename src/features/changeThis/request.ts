import type {Route} from '@/app/route'

/** Names from achat's own stylesheets. Each is in only one of them, so they say where something is made. */
const NAME = /^[a-z][a-z0-9-]*$/
const MOST_STEPS = 9

/** What someone pointed at, by the names of the elements around it. Nothing that's written there, not even in labels. */
export const placeOf = (element: Element): string => {
  const steps: string[] = []
  for (let at: Element | null = element.closest('svg') ?? element; at && at !== document.body && steps.length < MOST_STEPS; at = at.parentElement) {
    const names = [...at.classList].filter(name => NAME.test(name)).map(name => `.${name}`).join('')
    // Those without a name say little, except for what it is.
    if (names || !steps.length) steps.unshift(`${at.localName}${names}`)
  }
  return steps.join(' > ')
}

/** Which page it was on, without what it was about. */
export const pageOf = ({roomId, threadId, panel, screen}: Route): string =>
  [roomId === null ? 'the list of conversations' : threadId === null ? 'a conversation' : 'a thread', panel && `its page “${panel}”`, screen && `the page “${screen}”`].filter(Boolean).join(', ')

export type For = 'me' | 'room' | 'everyone'
const WHO: Record<For, string> = {me: 'only for me', room: 'for one conversation', everyone: 'for everyone'}

export interface Wish {
  words: string
  whom: For
  place: string
  page: string
}

/** Exactly what is sent. The person sees it before. Claude's side goes by “Answer with an extension” (worker/claude/task-prompt.md). */
export const requestFor = ({words, whom, place, page}: Wish, version: string): string => [
  `@Claude Please change this ${WHO[whom]}: ${words.trim()}`,
  `I pointed at \`${place}\` in ${page}, in version ${version} of achat.`,
  ...(whom === 'everyone' ? [] : ['Answer with an extension.']),
].join('\n\n')
