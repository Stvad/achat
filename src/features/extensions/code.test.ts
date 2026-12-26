import fc from 'fast-check'
import {expect, it} from 'vitest'
import {readClaims, seen} from './code'

it.each([
  ['a\u202eb', ['a', {unseen: 'U+202E'}, 'b']], ['\u200bx', [{unseen: 'U+200B'}, 'x']], ['a\u00a0b', ['a', {unseen: 'U+00A0'}, 'b']],
  ['x\r\n\ty z', ['x', {unseen: 'U+000D'}, '\n\ty z']], ['\u3164', [{unseen: 'U+3164'}]], ['e\u0301', ['e', {unseen: 'U+0301'}]], ['\u{e0041}', [{unseen: 'U+E0041'}]],
  ['\ud800', [{unseen: 'U+D800'}]], ['plain é “text” 你好', ['plain é “text” 你好']], ['', []],
])('shows what’s hidden in %j', (text, parts) => expect(seen(text)).toEqual(parts))

it('leaves nothing out', () => {
  fc.assert(fc.property(fc.string({unit: 'binary'}), text => {
    const back = seen(text).map(part => (typeof part === 'string' ? part : String.fromCodePoint(parseInt(part.unseen.slice(2), 16)))).join('')
    expect(back).toBe(text)
  }))
})

it('reads the name and description from the first comment only', () => {
  const claims = {name: 'Issue links', description: 'Makes links.'}
  expect(readClaims('/**\n * @name Issue links\n * @description Makes links.\n */\nx')).toEqual(claims)
  expect(readClaims('\n/* @name Issue links\r\n@description Makes links. */')).toEqual(claims)
  expect(readClaims('x()\n/** @name Issue links */')).toEqual({name: null, description: null})
  expect(readClaims('/** @names no */')).toEqual({name: null, description: null})
  expect(readClaims('')).toEqual({name: null, description: null})
})

it('keeps claims short and plain', () => {
  expect(readClaims(`/** @name ${'a'.repeat(61)}\n@description \u202e\u2066evil\u200b */`)).toEqual({name: `${'a'.repeat(60)}…`, description: 'evil'})
  expect(readClaims('/** @name \u202e */').name).toBeNull()
})
