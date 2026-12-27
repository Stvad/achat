import fc from 'fast-check'
import {describe, expect, it} from 'vitest'
import {toHtml} from '../../../shared/markdown'
import {bullets, codeBlock, link, mark, numbers, quote, type Selected} from './formatting'

/** `[` and `]` are around what's selected, or `|` is where the cursor is. */
const read = (shown: string): Selected => {
  const start = shown.search(/[[|]/)
  const end = shown.includes('|') ? start : shown.indexOf(']') - 1
  return {text: shown.replace(/[[\]|]/g, ''), start, end}
}
const show = ({text, start, end}: Selected) => (start === end ? `${text.slice(0, start)}|${text.slice(start)}` : `${text.slice(0, start)}[${text.slice(start, end)}]${text.slice(end)}`)

describe('marks', () => {
  it.each([
    ['around what’s selected', '**', 'so [nice] of you', 'so **[nice]** of you'],
    ['away again', '**', 'so **[nice]** of you', 'so [nice] of you'],
    ['away where they’re selected too', '**', 'so [**nice**] of you', 'so [nice] of you'],
    ['right beside the words, or they’d stay stars', '**', 'so[ nice ]of you', 'so **[nice]** of you'],
    ['with the cursor between them, to write there', '`', 'run |', 'run `|`'],
    ['one more around bold, not one less', '*', '**[nice]**', '***[nice]***'],
    ['and away from all three', '*', '***[nice]***', '**[nice]**'],
  ])('%s', (_, sign, before, after) => {
    expect(show(mark(sign)(read(before)))).toBe(after)
  })

  it('twice is what it was, for any words', () => {
    fc.assert(fc.property(fc.stringMatching(/^[a-c ]{0,6}$/), fc.stringMatching(/^[a-c]([a-c ]{0,5}[a-c])?$/), fc.stringMatching(/^[a-c ]{0,6}$/), fc.constantFrom('**', '_', '~~', '`'), (before, words, after, sign) => {
      const start: Selected = {text: before + words + after, start: before.length, end: before.length + words.length}
      expect(mark(sign)(mark(sign)(start))).toEqual(start)
    }))
  })
})

describe('lines', () => {
  it.each([
    ['all those selected', quote, 'a\nb[b\nc]c\nd', 'a\n[> bb\n> cc]\nd'],
    ['and away again', quote, '[> bb\n> cc]', '[bb\ncc]'],
    ['the one the cursor is in', bullets, 'a\nmi|lk', 'a\n- milk|'],
    ['one kind of list in place of the other', numbers, '[- milk\n- eggs]', '[1. milk\n2. eggs]'],
  ])('%s', (_, change, before, after) => {
    if (before.includes('|')) expect(change(read(before)).text).toBe(after.replace('|', ''))
    else expect(show(change(read(before)))).toBe(after)
  })

  it('twice is what it was, and the other lines stay as they are', () => {
    const line = fc.stringMatching(/^[a-c ]{0,5}$/)
    fc.assert(fc.property(fc.array(line, {minLength: 1, maxLength: 5}), fc.nat(30), fc.nat(30), fc.constantFrom(quote, bullets, numbers), (all, a, b, change) => {
      const text = all.join('\n')
      const [start, end] = [a, b].map(at => Math.min(at, text.length)).sort((x, y) => x - y)
      const once = change({text, start, end})
      expect(change(once).text).toBe(text)
      expect(once.text.split('\n').map(each => each.replace(/^(> |- |\d\. )/, ''))).toEqual(all)
    }))
  })

  it('keeps the cursor where it was in the words', () => {
    const {text, start, end} = bullets({text: 'milk', start: 2, end: 2})
    expect([text, start, end]).toEqual(['- milk', 4, 4])
  })
})

it('a link waits for its address, or for its words', () => {
  expect(link({text: 'see this', start: 4, end: 8})).toEqual({text: 'see [this]()', start: 11, end: 11})
  expect(link({text: 'https://x.example/', start: 0, end: 18})).toEqual({text: '[](https://x.example/)', start: 1, end: 1})
})

it('code gets lines of its own', () => {
  expect(show(codeBlock(read('so: [a = 1] ok')))).toBe('so: \n```\n[a = 1]\n```\n ok')
})

it('what they make is what gets sent', () => {
  const html = (change: (selected: Selected) => Selected) => toHtml(change({text: 'one\ntwo', start: 0, end: 7}).text)
  expect(html(mark('**'))).toContain('<strong>one<br>two</strong>')
  expect(html(mark('_'))).toContain('<em>')
  expect(html(mark('~~'))).toContain('<del>')
  expect(html(quote)).toContain('<blockquote>')
  expect(html(bullets)).toContain('<ul>')
  expect(html(numbers)).toContain('<ol>')
  expect(html(codeBlock)).toContain('<pre><code>')
})
