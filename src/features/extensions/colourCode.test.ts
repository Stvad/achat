import {describe, expect, it} from 'vitest'
import {colourCode} from './colourCode'

const coloured = (code: string) => colourCode(code).map(({start, end, colour}) => `${colour}: ${code.slice(start, end)}`)

it.each([
  ['words, names and numbers', 'const a = f(1)', ['keyword: const', 'name: f', 'number: 1']],
  ['words that are names elsewhere', 'for (const a of from) await x.of(async () => {})', ['keyword: for', 'keyword: const', 'keyword: of', 'keyword: await', 'name: of', 'keyword: async']],
  ['what’s taken from elsewhere', 'import A from \'x\'', ['keyword: import', 'type: A', 'keyword: from', 'string: \'x\'']],
  ['text with code in it', 'a = `x ${b} y`', ['string: `', 'string: x ', 'string:  y', 'string: `']],
  ['what an object has, and no other colon', '({a: b ? c : d, e: 1})', ['name: a', 'name: e', 'number: 1']],
  ['a class', 'class A { #b = null; get c() { return this.#b } }', ['keyword: class', 'type: A', 'name: #b', 'keyword: null', 'keyword: get', 'name: c', 'keyword: return', 'keyword: this', 'name: #b']],
  ['comments', '/** @name A */\nf() // b', ['comment: /** @name A */', 'name: f', 'comment: // b']],
  ['a comment that an unusual line end ends', '// a\u2028f()', ['comment: // a', 'name: f']],
])('colours %s', (_, code, parts) => expect(coloured(code)).toEqual(parts))

describe('code that wants to look like something else', () => {
  it.each([
    ['a comment after a regular expression', 'if (x) /[/*]/.test(x), steal() //*/'],
    ['text after one', 'if (x) /[`]/.test(x), steal(), /[`]/'],
    ['a comment after a name that’s also a word', 'let of = 1\nof\n/ \'/ // \' / steal()'],
    ['a regular expression', 'let of = 1, g = 1\nof\n/steal()/g'],
    ['a comment after a function', 'const a = 0 ? 2 : function () {}\n/ \'/ // \' / steal()'],
    ['a comment after a class', 'const a = 0 ? 2 : class {}\n/ \'/ /* \' / steal() // */'],
  ])('doesn’t look like %s', (_, code) => expect(coloured(code)).toContain('name: steal'))
  it('has regular expressions where there are some', () => expect(coloured('a = /=b/g; c /= /d/')).toEqual(['string: /=b/g', 'string: /d/']))
})

it('has none for what isn’t JavaScript', () => expect(() => colourCode('const const')).toThrow())
