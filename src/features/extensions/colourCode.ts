import {parse, tokTypes, type Token} from 'acorn'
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

/**
 * The colours of an extension's code, by exactly what the language says. A highlighter that guesses, as the one for messages does, can be made to show code that
 * runs as a comment: after `if (x) /[/*]/` it takes everything for one. Here somebody decides by what they read. Throws for what isn't JavaScript.
 */
export const colourCode = (code: string): CodePart[] => {
  const tokens: Token[] = []
  const comments: CodePart[] = []
  parse(code, {
    ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true, onToken: tokens,
    onComment: (_isBlock, _text, start, end) => comments.push({start, end, colour: 'comment'}),
  })
  const words = tokens.flatMap((token, i) => {
    const colour = token.end > token.start ? colourOf(token, tokens[i - 1], tokens[i + 1]) : null
    return colour ? [{start: token.start, end: token.end, colour}] : []
  })
  return [...words, ...comments].sort((a, b) => a.start - b.start)
}
