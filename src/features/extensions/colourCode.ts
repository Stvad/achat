import {Parser, tokTypes, type Token} from 'acorn'
import type {CodeColour, CodePart} from '@/app/extensionPoints'

/** Words that are names, too. Before a name or a text they can only be words of the language. */
const SOMETIMES = new Set(['as', 'from', 'get', 'of', 'set', 'static'])
const WORDS = new Set(['async', 'await', 'let', 'yield'])
const OPENS = new Set([tokTypes.braceL, tokTypes.comma])

const colourOf = ({type, value}: Token & {value?: unknown}, before: Token | undefined, after: Token | undefined): CodeColour | null => {
  if (type.keyword) return 'keyword'
  if (type === tokTypes.num) return 'number'
  if ([tokTypes.string, tokTypes.template, tokTypes.invalidTemplate, tokTypes.backQuote, tokTypes.regexp].includes(type)) return 'string'
  if (type === tokTypes.privateId) return 'name'
  if (type !== tokTypes.name) return null
  const word = String(value)
  if (before?.type !== tokTypes.dot && (WORDS.has(word) || (SOMETIMES.has(word) && (after?.type === tokTypes.name || after?.type === tokTypes.string)))) return 'keyword'
  if (/^\p{Lu}/u.test(word)) return 'type'
  return after?.type === tokTypes.parenL || (after?.type === tokTypes.colon && before && OPENS.has(before.type)) ? 'name' : null
}

/** What Acorn has for plugins, which its types leave out. */
interface Inside {
  input: string
  pos: number
  start: number
  type: unknown
  value: unknown
  finishOp(type: unknown, length: number): void
  readRegexp(): void
  parseExprAtom(...given: unknown[]): unknown
}
/** Acorn guesses from what came before whether a slash begins a regular expression, and is wrong after a name `of`, for one. Everything up to the next slash could then
 *  pass for text, and what comes after it for a comment. So here each slash divides, until the parser itself wants a value there. */
const Exact = Parser.extend(Base => class extends (Base as unknown as new (...given: unknown[]) => Inside) {
  readToken_slash() {
    const isAssign = this.input[this.pos + 1] === '='
    return this.finishOp(isAssign ? tokTypes.assign : tokTypes.slash, isAssign ? 2 : 1)
  }
  override parseExprAtom(...given: unknown[]) {
    if (this.type === tokTypes.assign && this.value === '/=') { // Acorn does the same for a slash alone
      this.pos = this.start + 1
      this.readRegexp()
    }
    return super.parseExprAtom(...given)
  }
} as unknown as typeof Parser)

/**
 * The colours of an extension's code, by exactly what the language says. A highlighter that guesses, as the one for messages does, can be made to show code that
 * runs as a comment: after `if (x) /[/*]/` it takes everything for one. Here somebody decides by what they read. Throws for what isn't JavaScript.
 */
export const colourCode = (code: string): CodePart[] => {
  const tokens: Token[] = []
  const comments: CodePart[] = []
  Exact.parse(code, {
    ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true, onToken: tokens,
    onComment: (_isBlock, _text, start, end) => comments.push({start, end, colour: 'comment'}),
  })
  const words = tokens.flatMap((token, i) => {
    const colour = token.end > token.start ? colourOf(token, tokens[i - 1], tokens[i + 1]) : null
    return colour ? [{start: token.start, end: token.end, colour}] : []
  })
  return [...words, ...comments].sort((a, b) => a.start - b.start)
}
