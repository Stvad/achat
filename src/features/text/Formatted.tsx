import {createElement, Fragment, useMemo, useState, type ReactNode} from 'react'
import {useChat} from '@/app/context'
import {personHref, useRoute} from '@/app/route'
import type {Mention} from '@/chat/api'
import './text.css'

/** A stretch of a text that leads somewhere. */
export interface Found {
  start: number
  end: number
  url: URL
}
/** Finds what becomes a link in words that aren't code or part of a link. In order, and not overlapping. */
export type FindLinks = (text: string) => readonly Found[]
const NONE: FindLinks = () => []

/** The part of a link that is in one piece of text. Formatting can cut a link into several. */
interface Part extends Found {
  /** What the reader takes for its words. */
  words: string
  isLast: boolean
}

interface Look {
  roomId: string
  me: string
  /** In each piece of text. */
  parts: ReadonlyMap<Node, readonly Part[]>
  /** What the reader takes for the words of each link that the sender made. */
  words: ReadonlyMap<Node, string>
  isLoud: boolean
}

// Senders write this HTML. It's read as data and rebuilt from the elements below, never inserted:
// what isn't listed here loses its tag and keeps its words, and only the attributes named in
// `draw` are looked at.
const SAME = new Set([
  'b', 'strong', 'i', 'em', 'u', 'del', 's', 'sub', 'sup', 'code', 'pre', 'blockquote', 'p', 'ul', 'li',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'thead', 'tbody', 'tr', 'th', 'td',
])
const DROPPED = 'script, style, template, textarea, mx-reply, title, noscript, iframe, object, svg, math'
const DEEPEST = 40

/** Leaves in the document only words that will be shown, so that its text is what the reader sees. */
const parse = (html: string) => {
  const {body} = new DOMParser().parseFromString(html, 'text/html')
  body.querySelectorAll(DROPPED).forEach(element => element.remove())
  // Pictures in the text are custom emoji, which would have to be loaded. Their names will do.
  body.querySelectorAll('img').forEach(image => image.replaceWith(image.getAttribute('alt') || image.getAttribute('title') || ''))
  return body
}

export const safeLink = (href: string): URL | null => {
  try {
    const url = new URL(href)
    return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url : null
  } catch {
    return null
  }
}

/** Senders write these too, and what looks like a sentence of achat's own must not stand in place of one. */
const PERSON_ID = /^(?=.{1,255}$)@[^\s\p{C}:]+:[^\s\p{C}/]+$/u
/** The person a link stands for, in either of the two ways Matrix writes that. */
export const mentionedUser = (href: string): string | null => {
  try {
    const [, id] = /^https:\/\/matrix\.to\/#\/([^/?]+)/.exec(href) ?? []
    const [, name] = /^matrix:u\/([^/?]+)/.exec(href) ?? []
    const user = id ? decodeURIComponent(id) : name ? `@${decodeURIComponent(name)}` : ''
    return PERSON_ID.test(user) ? user : null
  } catch {
    return null
  }
}

/** Leads to the page about that person, over the thread that's open, if any. Holding it opens the message's menu, as holding any other word does. */
const MentionLink = ({roomId, user, isMe, children}: {roomId: string; user: string; isMe: boolean; children: ReactNode}) =>
  <a className={isMe ? 'mention me' : 'mention'} href={personHref(roomId, user, useRoute().threadId)} title={user} draggable={false} data-hold>{children}</a>

const Spoiler = ({children}: {children: ReactNode}) => {
  const [shown, setShown] = useState(false)
  return shown ? <span className="spoiler">{children}</span> : <button className="spoiler" aria-label="Show what’s hidden" onClick={() => setShown(true)}><span aria-hidden="true">{children}</span></button>
}

const REORDERING = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/

/** Narrower than a space between words, so nobody sees them in an address. */
const THIN_SPACES = /[\u2006\u2008-\u200A\u202F\u205F]/g

/** Between two letters, any character may be drawn like a dot, except these: letters, digits, currencies, emoji, and usual punctuation and signs. */
const NO_DOT = String.raw`[\p{Lu}\p{Ll}\p{Lt}\p{Lo}\p{Sc}\p{Extended_Pictographic}!-\-\/-~\u00A1-\u00BF\u00D7\u00F7\u02B9-\u02BF\u2010-\u201F\u2030-\u203A\u2044\u2190-\u21FF\u2212\u221A\u221E\u2248-\u226B\u266D-\u266F\p{scx=Kana}]`
/** Other alphabets have digits and punctuation of their own, which are usual there. */
const LETTER = String.raw`[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\d]`
const LOOKS_LIKE_ADDRESS = new RegExp(String.raw`https?:\/\/|[\p{L}\p{N}]\p{M}*[.\u3002]\p{M}*\p{L}|${LETTER}\p{Mn}*(?!${NO_DOT})[^\s.\p{Mn}]\p{Mn}*${LETTER}`, 'iu')
/** Without the quotes, brackets and full stops around a word, which aren't part of an address. */
const INSIDE = /[\p{L}\p{N}].*[\p{L}\p{N}]/u

/** Whether a word is an address on this host. Anything that looks like an address and isn't plainly this one is not. */
const leadsTo = (word: string, hostname: string) => {
  try {
    const {hostname: named, username} = new URL(/^https?:\/\//i.test(word) ? word : `https://${word}`)
    // Letters of other alphabets can look like the usual ones. The address in its technical form can't.
    return named === hostname && !username && !/(^|\.)xn--/.test(hostname)
  } catch {
    return false
  }
}

/** Whether the words name an address that isn't the one they lead to. */
const misleads = (words: string, {protocol, hostname}: URL) => {
  if (protocol === 'mailto:') return false
  // Look-alikes of letters and dots become the usual ones, and what can't be seen goes.
  const seen = words.replace(THIN_SPACES, '').normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '')
  const addresses = seen.split(/\s+/).flatMap(word => INSIDE.exec(word)?.[0] ?? []).filter(word => LOOKS_LIKE_ADDRESS.test(word))
  return REORDERING.test(words) || addresses.some(address => !leadsTo(address, hostname))
}

/** `words` are what the reader takes for its words. If they name another address, it says where it really goes. */
const Link = ({url, words, isLast = true, children}: {url: URL; words: string; isLast?: boolean; children: ReactNode}) =>
  <><a href={url.href} title={url.href} target="_blank" rel="noreferrer noopener">{children}</a>{isLast && misleads(words, url) && ` (${url.hostname})`}</>

/** No name of a computer is longer. A sender can write a word as long as a message. */
const FAR = 255
/** One of `REORDERING`. */
const SUSPICIOUS = '\u202E'
/** JavaScript counts U+FEFF as a space, but nobody sees it. */
const isSpace = (character: string) => character !== '\uFEFF' && /\s/.test(character) && character.search(THIN_SPACES) < 0
/** With everything up to the next spaces, because an address can be put together from links that touch, and words
 *  between them. If that's too long to look at, the link has to say where it goes. */
const wordsAround = (text: string, start: number, end: number) => {
  let [from, to] = [start, end]
  while (from > 0 && from > start - FAR && !isSpace(text[from - 1])) from--
  while (to < text.length && to < end + FAR && !isSpace(text[to])) to++
  return text.slice(from, to) + (from === start - FAR || to === end + FAR ? SUSPICIOUS : '')
}

const LINE = new Set(['blockquote', 'br', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'li', 'ol', 'p', 'pre', 'table', 'td', 'th', 'tr', 'ul'])
const BLOCK = new RegExp(`</?(${[...LINE].filter(tag => tag !== 'br').join('|')})\\b`, 'i')
/** Whether all of it is words in lines, without paragraphs, lists or the like. */
export const isOnlyWords = (html: string) => !BLOCK.test(html)

/** Stands for code or a link beside words. It's no letter, so nothing before it counts as the start of a line. */
const SOMETHING = '\uFFFC'

interface Line {
  /** As the reader sees it, whatever formatting is in it. */
  seen: string
  /** The same with `SOMETHING` for each code and link, for finding more links. */
  open: string
  /** Where each piece of text begins in `open` and in `seen`. */
  nodes: {node: Node; at: number; seenAt: number}[]
}
/** A link that the sender made, on each line it goes over. */
interface Sent {
  node: Node
  on: {line: Line; start: number; end: number}[]
}

const linesOf = (body: Node) => {
  const lines: Line[] = []
  const links: Sent[] = []
  const begin = () => lines.push({seen: '', open: '', nodes: []})
  /** `closed` inside code and links. */
  const add = (node: Node, depth: number, closed: boolean) => {
    const line = lines.at(-1)!
    if (node.nodeType === Node.TEXT_NODE || depth > DEEPEST) {
      if (node.nodeType !== Node.TEXT_NODE && !closed) line.open += SOMETHING
      else if (!closed) {
        line.nodes.push({node, at: line.open.length, seenAt: line.seen.length})
        line.open += node.textContent
      }
      line.seen += node.textContent
      return
    }
    if (!(node instanceof Element)) return
    const isLink = node.localName === 'a'
    const user = isLink && mentionedUser(node.getAttribute('href') ?? '')
    if (user) { // drawn in one piece, whatever is in it
      if (!closed) line.open += SOMETHING
      line.seen += node.textContent || user
      return
    }
    const closes = isLink || node.localName === 'code' || node.localName === 'pre'
    const isLine = LINE.has(node.localName)
    if (isLine) begin()
    const [first, inside] = [lines.length - 1, lines.at(-1)!]
    const start = inside.seen.length
    if (closes && !closed) inside.open += SOMETHING
    node.childNodes.forEach(child => add(child, depth + 1, closed || closes))
    if (isLink) links.push({node, on: lines.slice(first).map((on, i) => ({line: on, start: i ? 0 : start, end: on.seen.length}))})
    if (isLine) begin()
  }
  begin()
  body.childNodes.forEach(node => add(node, 1, false))
  return {lines, links}
}

const lookAt = (body: Node, find: FindLinks): Pick<Look, 'parts' | 'words'> => {
  const {lines, links} = linesOf(body)
  const words = new Map(links.map(({node, on}) => [node, on.map(({line, start, end}) => wordsAround(line.seen, start, end)).join('\n')]))
  const parts = new Map<Node, Part[]>()
  for (const {seen, open, nodes} of lines) {
    if (!nodes.length) continue
    // What a link over code or another link says couldn't be told.
    const found = find(open).filter(({start, end}) => !open.slice(start, end).includes(SOMETHING))
    for (const {node, at, seenAt} of nodes) {
      const until = at + node.textContent!.length
      parts.set(node, found.filter(link => link.start < until && link.end > at).map(link => ({
        url: link.url, words: wordsAround(seen, link.start - at + seenAt, link.end - at + seenAt), isLast: link.end <= until,
        start: Math.max(link.start, at) - at, end: Math.min(link.end, until) - at,
      })))
    }
  }
  return {parts, words}
}

const drawText = (text: string, parts: readonly Part[]): ReactNode => {
  if (!parts.length) return text
  const drawn = parts.flatMap(({start, end, ...link}, i) => [text.slice(parts[i - 1]?.end ?? 0, start), <Link key={start} {...link}>{text.slice(start, end)}</Link>])
  return [...drawn, text.slice(parts.at(-1)!.end)]
}

const drawAll = (parent: Node, look: Look, depth: number): ReactNode[] => [...parent.childNodes].map((node, i) => <Fragment key={i}>{draw(node, look, depth + 1)}</Fragment>)

const draw = (node: Node, look: Look, depth: number): ReactNode => {
  if (node.nodeType === Node.TEXT_NODE) return drawText(node.textContent ?? '', look.parts.get(node) ?? [])
  if (depth > DEEPEST) return node.textContent
  if (!(node instanceof Element)) return null
  const tag = node.localName
  const children = () => drawAll(node, look, depth)
  if (SAME.has(tag)) return createElement(tag, null, ...children())
  switch (tag) {
    case 'br': return <br />
    case 'hr': return <hr />
    case 'div': return <div>{children()}</div>
    case 'ol': return <ol start={Number(node.getAttribute('start')) || undefined}>{children()}</ol>
    case 'table': return <div className="wide"><table>{children()}</table></div>
    case 'span':
      // The engine marks the word, whoever wrote it. Without the right to it, or in a quote, it told nobody.
      if (look.isLoud && node.hasAttribute('data-mx-room-mention') && !node.closest('blockquote')) return <span className="mention me">{children()}</span>
      if (node.hasAttribute('data-mx-spoiler')) return <Spoiler>{children()}</Spoiler>
      return node.hasAttribute('data-plain-body') ? <span className="as-typed">{children()}</span> : children()
    case 'a': {
      const href = node.getAttribute('href') ?? ''
      const user = mentionedUser(href)
      if (user) return <MentionLink roomId={look.roomId} user={user} isMe={user === look.me}>{node.textContent || user}</MentionLink>
      const url = safeLink(href)
      if (!url) return children()
      return <Link url={url} words={look.words.get(node)!}>{children()}</Link>
    }
    default: return children()
  }
}

/** Text with formatting, from HTML that a sender wrote. */
export const Formatted = ({roomId, html, find = NONE, isLoud = false}: {roomId: string; html: string; find?: FindLinks; isLoud?: boolean}) => {
  const {people: {me}} = useChat()
  return useMemo(() => {
    const body = parse(html)
    return drawAll(body, {roomId, me, isLoud, ...lookAt(body, find)}, 0)
  }, [roomId, html, me, find, isLoud])
}

/** The same for text without any. */
export const Plain = ({text, find}: {text: string; find: FindLinks}) =>
  useMemo(() => drawText(text, find(text).map(link => ({...link, words: wordsAround(text, link.start, link.end), isLast: true}))), [text, find])

/** Who a message's text mentions, by the words that stand for them, so editing it can keep that. */
export const mentionsOf = (html: string): Mention[] =>
  [...parse(html).querySelectorAll('a:not([data-bare-user-id])')].flatMap(link => {
    const userId = mentionedUser(link.getAttribute('href') ?? '')
    return userId && link.textContent ? {userId, text: link.textContent} : []
  })
