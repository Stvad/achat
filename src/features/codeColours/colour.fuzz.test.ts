import fc from 'fast-check'
import hljs from 'highlight.js/lib/common'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {usable} from '../text/Coloured'
import {colour} from './colour'

const language = fc.constantFrom('js', 'tsx', 'python', 'html', 'css', 'scss', 'ruby', 'perl', 'json', 'bash', 'diff', 'markdown', 'sql', 'php', 'cpp', 'yaml')
// Left out: \r and \0, which a parser of HTML changes
const piece = fc.oneof(
  fc.constantFrom('<', '>', '&', '&amp;', '"', '\'', '`', '${', '}', '//', '/*', '*/', '\n', '<script>', '</script>', '<span class="hljs-string">', '</span>', '#', '-', '+', 'const ', 'class A', ' 1 ', '\u{1F389}', '\\\u{1F389}', '$\u{1F389}'),
  fc.string({maxLength: 5}),
)
const code = fc.array(piece, {maxLength: 25}).map(all => all.join(''))

/** Where a parser of HTML finds the numbers in what highlight.js writes. */
const numbersIn = (html: string) => {
  const {body} = new DOMParser().parseFromString(`<pre>.${html}</pre>`, 'text/html')
  let at = -1
  const found: {start: number; end: number}[] = []
  const walk = (node: Node, isNumber: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const start = at
      at += node.textContent!.length
      if (isNumber && at > start) found.push({start, end: at})
    } else for (const child of node.childNodes) walk(child, node instanceof Element && node.classList.contains('hljs-number'))
  }
  walk(body, false)
  return {found, length: at}
}

fuzz('each colour is on the characters that highlight.js means', 300, fc.property(language, code, (language, code) => {
  const parts = colour(code, language)
  const isWhole = (at: number) => !/^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(code.slice(Math.max(0, at - 1), at + 1))
  expect(usable(parts, code)).toEqual(parts.filter(({start, end}) => isWhole(start) && isWhole(end)))
  const {found, length} = numbersIn(hljs.highlight(code, {language, ignoreIllegals: true}).value)
  expect(length).toBe(code.length)
  const isNumber = (at: number) => parts.some(({start, end, colour}) => colour === 'number' && start <= at && at < end)
  for (const {start, end} of found) for (let at = start; at < end; at++) expect(isNumber(at), `${at} in ${code}`).toBe(true)
}))
