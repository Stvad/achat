// What a card shows is read from the words of Claude's message (worker/claude/report.ts), which is what everybody has,
// also in other apps and in old messages. It's as current as that message, which Claude mostly, but not always, changes.
import type {Message} from '@/chat/api'

export type State = 'ready' | 'working' | 'stopped' | 'merged'
export interface PullCard {
  number: string
  state: State
  label: string
  /** These are HTML from a sender: only for `Formatted`. */
  title: string
  description: string
  /** What Claude says about it, a paragraph each. */
  remarks: readonly string[]
  /** How large it is, and whether its description says more. */
  about: string
  page: URL
  /** Where the owner approves it. */
  approve: URL | null
}

const MERGED = 'It’s merged.'
const READY = 'The pull request is ready for review.'
/** By how the message begins, and a paragraph after what it quotes. The first that fits counts. */
const STATES: readonly {begins: string; then?: string; state: State; label: string}[] = [
  {begins: READY, then: MERGED, state: 'merged', label: 'Merged'},
  {begins: READY, then: 'The owner approved it', state: 'working', label: 'Approved, checks running'},
  {begins: READY, then: 'Its checks are still running.', state: 'ready', label: 'Ready for review, checks running'},
  {begins: READY, then: 'The checks passed.', state: 'ready', label: 'Ready for review'},
  {begins: 'The pull request is ready. It merges', state: 'working', label: 'Needs no approval'},
  {begins: 'The pull request can’t be approved yet.', state: 'stopped', label: 'Not ready'},
  {begins: 'The pull request can’t go in:', state: 'stopped', label: 'Can’t go in'},
  {begins: 'Not ready for review right now:', state: 'stopped', label: 'Not ready'},
  {begins: 'The pull request was closed without merging', state: 'stopped', label: 'Closed'},
  {begins: 'This no longer counts', state: 'stopped', label: 'Out of date'},
  {begins: 'This doesn’t count', state: 'stopped', label: 'Out of date'},
  // Only in messages from before 2026-12-28.
  {begins: 'There’s a newer result for this one', state: 'stopped', label: 'Out of date'},
  {begins: MERGED, state: 'merged', label: 'Merged'},
]
const PAGE = /^https:\/\/github\.com\/Stvad\/achat\/pull\/([1-9]\d*)$/
/** Where the owner approves, as Claude's Worker links to it (`MERGE_PAGE` in wrangler.jsonc). */
export const APPROVAL_PAGE = 'https://achat-merge.vlad-ccc.workers.dev/'
const APPROVE = /(with their fingerprint(?:, and I’ll merge it once the checks pass)?):\s*$/

const htmlOf = (nodes: readonly Node[]) => {
  const holder = document.implementation.createHTMLDocument('').createElement('div')
  holder.append(...nodes)
  return holder.innerHTML
}
const textOf = (nodes: readonly Node[]) => nodes.map(node => node.textContent).join('').trim()
const isWords = (node: Node) => !(node instanceof Element) || !/^(p|ul|ol|pre|blockquote|table|h[1-6]|hr|div)$/.test(node.localName)

/** The title is all that comes before the first blank line. */
const splitQuote = (quote: Element): [title: Node[], description: Node[]] => {
  const nodes = [...quote.childNodes]
  if (nodes[0] instanceof Element && nodes[0].localName === 'p') return [[...nodes[0].childNodes], nodes.slice(1)]
  const end = nodes.findIndex(node => !isWords(node))
  return end < 0 ? [nodes, []] : [nodes.slice(0, end), nodes.slice(end)]
}

const isSpelledOut = (link: Element) => link.localName === 'a' && link.textContent === link.getAttribute('href')
/** The link at the end of a paragraph, if that's where this pull request is approved. */
const approveLinkIn = (paragraph: Element, number: string): {link: Element; url: URL} | null => {
  const [words, link] = [...paragraph.childNodes].slice(-2)
  if (!(link instanceof Element) || !isSpelledOut(link) || !(words instanceof Text) || !APPROVE.test(words.data)) return null
  // Any other address stays in the text. Old messages have the one from before the page had its own.
  return link.textContent === `${APPROVAL_PAGE}${number}` ? {link, url: new URL(link.textContent)} : null
}

/** Null for a message that isn't about the state of a pull request, or says it in a way that this doesn't know. Then
 *  the message shows as it is, so nothing in it may get lost here without that. */
export const readCard = (html: string): PullCard | null => {
  const {body} = new DOMParser().parseFromString(html, 'text/html')
  const parts = [...body.children]
  const at = parts.findIndex(({localName}) => localName === 'blockquote')
  if (at < 1 || parts.some(({localName}, i) => i !== at && localName !== 'p')) return null
  if ([...body.childNodes].some(node => !(node instanceof Element) && node.textContent!.trim())) return null
  const [before, after] = [parts.slice(0, at), parts.slice(at + 1)]
  const headline = textOf(before).replace(/ It says:$/, '')
  const known = STATES.find(({begins, then = ''}) => headline.startsWith(begins) && after.some(part => part.textContent!.startsWith(then)))
  const linked = after.find(({lastElementChild: link}) => link && isSpelledOut(link) && PAGE.test(link.textContent!))
  const [title, description] = splitQuote(parts[at])
  if (!known || !linked || !textOf(title)) return null
  const page = linked.lastElementChild!
  const href = page.textContent!
  const number = PAGE.exec(href)![1]
  page.remove()
  const rest = after.filter(part => part !== linked && !(known.state === 'merged' && part.textContent === MERGED))
  const approve = known.state === 'ready' ? rest.map(part => approveLinkIn(part, number)).find(found => found !== null) : null
  if (approve) {
    const words = approve.link.previousSibling!
    words.textContent = words.textContent!.replace(APPROVE, '$1.')
    approve.link.remove()
  }
  return {
    number, state: known.state, label: known.label, title: htmlOf(title), description: htmlOf(description),
    remarks: [...headline === known.begins ? [] : before, ...rest].map(part => part.innerHTML),
    about: [...linked.childNodes].map(node => node.textContent!.trim().replace(/:$/, '.')).filter(Boolean).join(' '),
    page: new URL(href), approve: approve?.url ?? null,
  }
}

const read = new WeakMap<Message['content'], PullCard | null>()
/** Only of Claude, whose account has no other sign than its name. The chat API gives the id with it where two could
 *  be mixed up. */
export const cardOf = ({kind, senderName, trustIssue, content}: Message): PullCard | null => {
  if (kind !== 'm.text' || senderName !== 'Claude' || trustIssue || typeof content.html !== 'string') return null
  if (!read.has(content)) read.set(content, readCard(content.html))
  return read.get(content)!
}
