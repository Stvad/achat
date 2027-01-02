import hljs from 'highlight.js/lib/common'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import powershell from 'highlight.js/lib/languages/powershell'
import type {CodeColour, CodePart} from '@/app/extensionPoints'

hljs.registerLanguage('dockerfile', dockerfile)
hljs.registerLanguage('powershell', powershell)

/** By what highlight.js calls it. What isn't here looks like what it's in. */
const COLOURS: Partial<Record<string, CodeColour | 'plain'>> = {
  comment: 'comment', quote: 'comment',
  keyword: 'keyword', literal: 'keyword', operator: 'plain', bullet: 'keyword',
  string: 'string', regexp: 'string', link: 'string', code: 'string',
  number: 'number', symbol: 'number',
  title: 'name', section: 'name', name: 'name', attr: 'name', attribute: 'name', property: 'name',
  'selector-tag': 'name', 'selector-class': 'name', 'selector-id': 'name', 'selector-attr': 'name', 'selector-pseudo': 'name',
  type: 'type', built_in: 'type', variable: 'type', 'template-variable': 'type', meta: 'type',
  addition: 'added', deletion: 'removed', subst: 'plain',
}
const colourOf = (names: string, around: CodeColour | 'plain'): CodeColour | 'plain' => {
  if (names.startsWith('language-')) return 'plain' // another language inside of this one
  if (names.startsWith('hljs-title class_')) return 'type'
  return COLOURS[names.split(' ')[0].replace('hljs-', '')] ?? around
}

/** All that highlight.js writes. */
const PIECE = /<span class="([^"]*)">|(<\/span>)|(&(?:amp|lt|gt|quot|#x27);)|[^<&]+/g

/** Which colour each stretch of the code has, or nothing for a language that isn't known. */
export const colour = (code: string, language: string): CodePart[] => {
  if (!hljs.getLanguage(language)) return []
  const parts: CodePart[] = []
  const inside: (CodeColour | 'plain')[] = ['plain']
  let at = 0
  for (const [piece, names, closes, character] of hljs.highlight(code, {language, ignoreIllegals: true}).value.matchAll(PIECE)) {
    const now = inside.at(-1)!
    if (names !== undefined) inside.push(colourOf(names, now))
    else if (closes) inside.pop()
    else {
      const [start, last] = [at, parts.at(-1)]
      at += character ? 1 : piece.length
      if (last?.end === start && last.colour === now) last.end = at
      else if (now !== 'plain') parts.push({start, end: at, colour: now})
    }
  }
  return parts
}
