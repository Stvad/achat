// What a card shows is read from the words of Claude's message (worker/claude/report.ts), which is what everybody has,
// also in other apps and in old messages. Claude changes that message when something changes, and so the card.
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
  about: readonly string[]
  page: URL
  /** Where the owner approves it. */
  approve: URL | null
}

const MERGED = 'It’s merged.'
/** By how the message begins, and what comes after what it quotes. The first that fits counts. `says`: all of the
 *  beginning, so that it needn't be repeated. */
const STATES: readonly {begins: string; then?: string; state: State; label: string; says?: true}[] = [
  {begins: 'The pull request is ready for review.', then: MERGED, state: 'merged', label: 'Merged', says: true},
  {begins: 'The pull request is ready for review.', then: 'The owner approved it', state: 'working', label: 'Approved, checks running', says: true},
  {begins: 'The pull request is ready for review.', then: 'Its checks are still running.', state: 'ready', label: 'Ready for review, checks running', says: true},
  {begins: 'The pull request is ready for review.', then: 'The checks passed.', state: 'ready', label: 'Ready for review', says: true},
  {begins: 'The pull request is ready. It merges by itself.', state: 'working', label: 'Merges by itself', says: true},
  {begins: 'The pull request can’t be approved yet.', state: 'stopped', label: 'Not ready', says: true},
  {begins: 'The pull request can’t go in:', state: 'stopped', label: 'Can’t go in'},
  {begins: 'Not ready for review right now:', state: 'stopped', label: 'Not ready'},
  {begins: 'The pull request was closed without merging', state: 'stopped', label: 'Closed'},
  {begins: 'This no longer counts', state: 'stopped', label: 'Out of date'},
  {begins: 'This doesn’t count', state: 'stopped', label: 'Out of date'},
  {begins: 'There’s a newer result for this one', state: 'stopped', label: 'Out of date'},
  {begins: MERGED, state: 'merged', label: 'Merged', says: true},
]
const PAGE = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)$/
const APPROVE = /(with their fingerprint(?:, and I’ll merge it once the checks pass)?):\s*$/

const htmlOf = (nodes: readonly Node[]) => {
  const holder = document.implementation.createHTMLDocument('').createElement('div')
  holder.append(...nodes.map(node => node.cloneNode(true)))
  return holder.innerHTML
}
const textOf = (nodes: readonly Node[]) => nodes.map(node => node.textContent).join('').trim()
const isWords = (node: Node) => !(node instanceof Element) || !/^(p|ul|ol|pre|blockquote|table|h[1-6]|hr|div)$/.test(node.localName)

/** The title is all that comes before the first blank line. */
const splitQuote = (quote: Element): [title: Node[], description: Node[]] => {
  const nodes = [...quote.childNodes].filter(node => node instanceof Element || node.textContent!.trim())
  if (nodes[0] instanceof Element && nodes[0].localName === 'p') return [[...nodes[0].childNodes], nodes.slice(1)]
  const end = nodes.findIndex(node => !isWords(node))
  return end < 0 ? [nodes, []] : [nodes.slice(0, end), nodes.slice(end)]
}

/** Takes the address at the end of a paragraph away, if that's where it's approved. */
const takeApprove = (paragraph: Element): URL | null => {
  const [words, link] = [...paragraph.childNodes].slice(-2)
  if (!(link instanceof Element) || link.localName !== 'a' || !APPROVE.test(words.textContent!)) return null
  const url = URL.parse(link.getAttribute('href') ?? '')
  if (!url || !/^https?:$/.test(url.protocol)) return null
  words.textContent = words.textContent!.replace(APPROVE, '$1.')
  link.remove()
  return url
}

/** Null for a message that isn't about the state of a pull request, or says it in a way that this doesn't know. Then
 *  the message shows as it is, so nothing in it may get lost here without that. */
export const readCard = (html: string): PullCard | null => {
  const parts = [...new DOMParser().parseFromString(html, 'text/html').body.children]
  const at = parts.findIndex(({localName}) => localName === 'blockquote')
  if (at < 1 || parts.some(({localName}, i) => i !== at && localName !== 'p')) return null
  const [before, after] = [parts.slice(0, at), parts.slice(at + 1)]
  const headline = textOf(before)
  const known = STATES.find(({begins, then = ''}) => headline.startsWith(begins) && after.some(part => part.textContent!.startsWith(then)))
  const [title, description] = splitQuote(parts[at])
  const linked = after.find(part => PAGE.test(part.lastElementChild?.getAttribute('href') ?? ''))
  if (!known || !linked || !textOf(title)) return null
  const page = linked.lastElementChild!
  const href = page.getAttribute('href')!
  page.remove()
  const rest = after.filter(part => part !== linked && part.textContent !== known.then)
  const approve = rest.map(takeApprove).find(url => url !== null) ?? null
  return {
    number: PAGE.exec(href)![1], state: known.state, label: known.label, title: htmlOf(title), description: htmlOf(description),
    remarks: [...known.says ? [] : before, ...rest].map(part => htmlOf([...part.childNodes])),
    about: [...linked.childNodes].map(node => node.textContent!.trim().replace(/:$/, '.')).filter(Boolean),
    page: new URL(href), approve,
  }
}

const read = new WeakMap<Message['content'], PullCard | null>()
/** Only of Claude, whose account has no other sign than its name. The chat API gives the id with it where two could
 *  be mixed up. */
export const cardOf = ({kind, senderName, content}: Message): PullCard | null => {
  if (kind !== 'm.text' || senderName !== 'Claude' || typeof content.html !== 'string') return null
  if (!read.has(content)) read.set(content, readCard(content.html))
  return read.get(content)!
}
