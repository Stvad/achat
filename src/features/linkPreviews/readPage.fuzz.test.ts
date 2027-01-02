import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {readPage} from './readPage'

const AT = 'https://example.org/posts/1'
const piece = fc.oneof(
  fc.constantFrom('<', '>', '"', '\'', '=', ' ', '/', '<!--', '-->', '<meta ', '<title', '</title>', '<script>', '</script>', '<svg', '</svg', 'property=', 'og:title', 'og:image', 'content=', '&#', ';', '&amp;', 'https://', '//', '\n'),
  fc.string({maxLength: 5, unit: 'binary'}),
)

fuzz('comes to an end with anything, and has nothing but text and an address', 1000, fc.property(fc.array(piece, {maxLength: 60}), pieces => {
  const {title, description, picture} = readPage(pieces.join(''), AT)
  expect([typeof title, typeof description]).toEqual(['string', 'string'])
  if (picture !== null) expect(new URL(picture).href).toBe(picture)
}))

const escaped = (text: string) => [...text].map(char => `&#${char.codePointAt(0)};`).join('')
const words = fc.string({maxLength: 30, unit: 'grapheme'}).map(text => text.trim()).filter(Boolean)
const noise = fc.constantFrom('', '\n', '<meta charset=utf-8>', '<link rel=icon href="/a>b.png">', '<script>if (a<b) document.write("<title>no</title>")</script>', '<!-- <meta property="og:title" content="no"> -->', '<style>a{}</style>', '<meta name=viewport content="width=device-width">')
fuzz('finds what a page says, whatever stands around it and however it’s written', 300, fc.property(words, words, fc.array(noise, {minLength: 4, maxLength: 4}), fc.constantFrom('"', '\''), fc.boolean(), (title, description, [a, b, c, d], quote, isFirst) => {
  const meta = (name: string, content: string) => (isFirst ? `<meta property=${quote}${name}${quote} content=${quote}${escaped(content)}${quote}>` : `<META content=${quote}${escaped(content)}${quote}\n property = ${name} />`)
  const page = `<html><head>${a}${meta('og:title', title)}${b}${meta('og:description', description)}${c}<title>other</title>${meta('og:image', '/a.png')}${d}`
  expect(readPage(page, AT)).toEqual({title, description, picture: 'https://example.org/a.png'})
}))
