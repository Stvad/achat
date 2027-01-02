import {expect, it} from 'vitest'
import {charsetOf, decodeEntities, readPage} from './readPage'

const AT = 'https://example.org/posts/1'
const read = (html: string) => readPage(html, AT)

it('goes by what a page says for previews, before its title', () => {
  expect(read(`<!DOCTYPE html><html><head><title>A post | Example</title>
    <meta property="og:title" content="A post"><meta name="description" content="Plain"><META content='About &amp; more' PROPERTY='og:description'/>
    <meta property=og:image content=/a.png></head>`)).toEqual({title: 'A post', description: 'About & more', picture: 'https://example.org/a.png'})
})

it('has the title and the plain description if there’s nothing else', () => {
  expect(read('<title data-x="a>b">\n A &lt;post&gt; </title><meta name=description content="Plain">')).toEqual({title: 'A <post>', description: 'Plain', picture: null})
  expect(read('{"not": "a page"}')).toEqual({title: '', description: '', picture: null})
})

it('doesn’t take for a tag what’s in a script, a comment or a drawing', () => {
  const other = '<meta property="og:title" content="wrong"><title>wrong</title>'
  expect(read(`<!-- ${other} --><script>"${other}"</script><style>${other}</style><svg>${other}</svg><noscript>${other}</noscript><title>right</title>`).title).toBe('right')
  for (const open of ['<!--', '<script>', '<title>']) expect(read(open + other.replace('</title>', ''))).toMatchObject({title: ''})
})

it('takes the first of each, and not an empty one', () => {
  expect(read('<meta property="og:title" content=""><meta property="og:title" content="one"><meta property="og:title" content="two">').title).toBe('one')
})

it('reads what stands for a character', () => {
  expect(decodeEntities('&#39;&#x1F600;&rsquo;&unknown;&#0;&#xD800;&#99999999;&amp;lt;')).toBe('\'😀’&unknown;&#99999999;&lt;')
})

it('finds out how it’s written', () => {
  expect([charsetOf('text/html; charset=ISO-8859-1', ''), charsetOf('text/html', '<meta charset="windows-1251">'), charsetOf('text/html', '<meta http-equiv=Content-Type content="text/html; charset=koi8-r">'), charsetOf('', '')])
    .toEqual(['ISO-8859-1', 'windows-1251', 'koi8-r', 'utf-8'])
})
