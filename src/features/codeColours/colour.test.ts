import hljs from 'highlight.js/lib/common'
import {expect, it} from 'vitest'
import {LANGUAGES} from '../../../worker/claude/words'
import {colour} from './colour'

const coloured = (code: string, language: string) => colour(code, language).map(({start, end, colour}) => `${colour}: ${code.slice(start, end)}`)

it.each([
  ['js', 'const a = `x ${b} "y"` // <&', ['keyword: const', 'string: `x ', 'string:  "y"`', 'comment: // <&']],
  ['ts', 'class A { b = 1 }', ['keyword: class', 'type: A', 'number: 1']],
  ['json', '{"a": [true, "b"]}', ['name: "a"', 'keyword: true', 'string: "b"']],
  ['html', '<a href=\'x\'>&amp;</a>', ['name: a', 'name: href', 'string: \'x\'', 'number: &amp;', 'name: a']],
  ['diff', '-old\n+new', ['removed: -old', 'added: +new']],
  ['js', '1\r\n\u{1F389} 2', ['number: 1', 'number: 2']],
  ['python', 'class A(B): pass', ['keyword: class', 'type: A', 'type: B', 'keyword: pass']],
  ['js', 'console', ['type: console']],
  ['js', '/** @x a */', ['comment: /** @x a */']],
  ['markdown', '# a <b>x</b>', ['name: # a ', 'name: b', 'name: x', 'name: b']],
  ['docker', 'FROM x', ['keyword: FROM']],
  ['ps1', '# x', ['comment: # x']],
  ['nothing-known', 'const a = 1', []],
  ['constructor', 'const a = 1', []],
])('colours %s', (language, code, parts) => expect(coloured(code, language)).toEqual(parts))

it('knows every language that Claude’s messages name', () => expect([...LANGUAGES].filter(language => !hljs.getLanguage(language))).toEqual([]))
