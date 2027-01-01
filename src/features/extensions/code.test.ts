import fc from 'fast-check'
import {describe, expect, it} from 'vitest'
import {besidesQuotes, extensionsIn, messageWith, readClaims} from '../../../shared/extension'
import {toOutgoing} from '../../../shared/markdown'
import {countLines, countUnseen, inBoxes, inMarkedStretches, inStretches, isMuchLeft, seen} from './code'
import {quote, readable} from '../../../worker/claude/words'

it.each([
  ['a\u202eb', ['a', '<U+202E>', 'b']], ['\u200bx', ['<U+200B>', 'x']], ['a\u00a0b', ['a', '<U+00A0>', 'b']],
  ['x\r\n\ty z', ['x\r\n\ty z']], ['// x\u2028y()', ['// x', '<U+2028>\n', 'y()']], ['x\ry', ['x', '<U+000D>\n', 'y']], ['\u3164', ['<U+3164>']], ['e\u0301', ['e', '<U+0301>']], ['\u{e0041}', ['<U+E0041>']],
  ['\ud800', ['<U+D800>']], ['plain é “text” 你好', ['plain é “text” 你好']], ['', []],
])('shows what’s hidden in %j', (text, parts) => expect(seen(text).map(part => (typeof part === 'string' ? part : `<${part.name}>${part.endsLine ? '\n' : ''}`))).toEqual(parts))

it('leaves nothing out', () => {
  fc.assert(fc.property(fc.string({unit: 'binary'}), text => {
    expect(seen(text).map(part => (typeof part === 'string' ? part : part.is)).join('')).toBe(text)
  }))
})

it.each([[0, 1], [499, 1], [501, 2], [1400, 3]])('cuts long code only after line ends, and %i of them make %i stretches', (ends, count) => {
  const text = `${'x()\n'.repeat(ends)}y`
  const all = inStretches(text).map(({text}) => text)
  expect([all.length, all.join('') === text, all.slice(0, -1).every(one => one.endsWith('\n'))]).toEqual([count, true, true])
})
it('leaves out nothing, cuts no character in two, and draws never much at once, however long a line is', () => {
  const piece = fc.record({text: fc.constantFrom('x', '👀', '\r\n', '\n', '\u200b', 'x()\n'), times: fc.nat(12_000)})
  fc.assert(fc.property(fc.array(piece, {maxLength: 5}), pieces => {
    const code = pieces.map(({text, times}) => text.repeat(times)).join('')
    const all = inStretches(code)
    expect(all.map(({text}) => text).join('') === code).toBe(true)
    expect(all.some(({text}, i) => text.endsWith('\r') && all[i + 1]?.text.startsWith('\n')), 'or an end of a line would look like two').toBe(false)
    for (const {text, rows, blank} of all) {
      if (blank) continue // one mark
      expect(text.length).toBeLessThanOrEqual(10_000)
      expect(text.split('\n').length).toBeLessThanOrEqual(501)
      expect(/^[\udc00-\udfff]|[\ud800-\udbff]$/.test(text)).toBe(false)
      expect(rows).toBeGreaterThanOrEqual(text ? 1 : 0)
    }
  }), {numRuns: 50})
})
it('cuts a long line beside a word and not in it, where a search would miss it', () => {
  for (const before of [9990, 9995, 9999]) {
    const all = inStretches(`${' '.repeat(before)}fetch(x)${' '.repeat(500)}`)
    expect(all.some(({text}) => text.includes('fetch'))).toBe(true)
  }
  expect(inStretches('x'.repeat(10_001)).map(({text, goesOn}) => [text.length, goesOn])).toEqual([[10_000, false], [1, true]])
})
it.each(['\r', '\u2028', '\u2029'])('doesn’t say that a line goes on after %j, which ends it for the browser', end => {
  const code = `//${'x'.repeat(9_997)}${end}send() // ${'x'.repeat(20)}`
  const marked = `${'\u200b'.repeat(999)}${end}send()${'\u200b'.repeat(600)}`
  for (const all of [inStretches(code), inMarkedStretches(marked)]) expect([all[1].text.startsWith('send()'), all[1].goesOn]).toEqual([true, false])
})
it('puts no more marks into one stretch than can be drawn at once', () => {
  const code = `a\n${'\u200b'.repeat(4500)}\nb`
  const all = inMarkedStretches(code)
  expect(all.map(({text}) => text).join('')).toBe(code)
  expect(Math.max(...all.map(({text}) => countUnseen(text)))).toBeLessThanOrEqual(1000)
  expect(all.filter(({goesOn}) => goesOn).length).toBeGreaterThan(2)
})
it('counts what can’t be seen in all of the code', () => expect(countUnseen(`a\u200b${'x'.repeat(20_000)}\u202e\r\n\tb`)).toBe(2))

it('counts every line that the code has', () => expect(countLines('a\r\nb\nc\rd\u2028e\u2029f')).toBe(6))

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
  expect(readClaims(`/** @name ${'a'.repeat(59)}👍👍 */`).name, 'the engine takes no half of a character').toBe(`${'a'.repeat(59)}👍…`)
})

it.each([
  ['nothing changed', 'a\nb\nc', 'a\nb\nc', true], ['all of it gone', 'aaaa\nbbbb', 'cccc', false], ['an empty text', 'aaaa', '', false],
  ['the order changed', 'aaaa\nbbbb', 'bbbb\naaaa', true], ['a third left', 'aaaa\nbbbb\ncccc', 'aaaa\nx', true], ['less than that', 'aaaa\nbbbb\ncccc\ndddd', 'aaaa', false],
  ['a change in the middle of one line', 'aaaaXbbbb', 'aaaaYbbbb', true], ['the same letter doubled', 'aa', 'a', true],
])('can tell whether much of some code is left: %s', (_, before, now, is) => expect(isMuchLeft(before, now)).toBe(is))

/** The only one, if there's just one. */
const findExtension = (text: string) => { const all = extensionsIn(text); return all.length === 1 ? all[0] : null }

describe('finding an extension in a message', () => {
  const code = '/**\n * @name Big\n */\nexport default ({change}) =>\n  change(1)\n// End'
  const block = (text: string, language = '', fence = '```') => `${fence}${language}\n${text}\n${fence}`

  it('finds it in a block of code, whatever is around it, also the way Claude quotes a session', () => {
    expect(findExtension(`Here it is:\n${block(code, 'js')}\nI didn’t try it.`)).toBe(`${code}\n`)
    expect(findExtension(`${block('const a = 1')}\nand\n${block(code)}`)).toBe(`${code}\n`)
    expect(findExtension(quote(readable(`Here it is:\n\n${block(code, 'js')}`)))).toBe(`${code}\n`)
    const inside = code.replace('change(1)', '`\n```\n`')
    for (const fence of ['````', '~~~']) expect(findExtension(block(inside, '', fence))).toBe(`${inside}\n`)
    expect(findExtension(block(code).replace(/^/gm, '  ').replaceAll('\n', '\r\n'))).toBe(`${code}\n`)
  })

  it('finds none that was cut off on the way, which ends in a block as well', () => {
    const answer = `Here it is:\n\n${block(code)}`
    for (let end = 0; end < answer.length - 7; end++) expect(findExtension(quote(readable(answer.slice(0, end)))), answer.slice(0, end)).toBeNull()
  })

  it('takes no time for a long message that was made to be slow', () => {
    const started = performance.now()
    for (const line of ['```a', '~~~', '│ ```', '@name ```']) findExtension(`@name\n${`${line}\n`.repeat(12_000)}`)
    expect(performance.now() - started).toBeLessThan(500)
  })

  it('leaves the code’s own marks alone, quoted or not', () => {
    const marked = code.replace('change(1)', 'change(`\n> a\n│ b\n> │ c\n`)')
    expect(findExtension(block(marked))).toBe(`${marked}\n`)
    expect(findExtension(quote(readable(block(marked))))).toBe(`${marked}\n`)
    expect(findExtension(block(marked).replace(/^/gm, '> '))).toBe(`${marked}\n`)
  })

  it('finds each of several, and none that goes on after the quotation it began in', () => {
    const other = code.replace('Big', 'Small')
    expect(extensionsIn(`${block(code)}\n${quote(block(other))}\n${block(code)}`)).toEqual([`${code}\n`, `${other}\n`, `${code}\n`])
    expect(extensionsIn(`${quote(`\`\`\`\n${code.slice(0, -6)}`)}\n// End\n\`\`\``)).toEqual([])
  })

  it('tells what a message says itself from what it quotes', () => {
    expect(besidesQuotes(`${quote('Here it is')}\n@ann:x asked for this.`)).toBe('@ann:x asked for this.')
    expect([besidesQuotes('Just words'), besidesQuotes(quote('Only that'))]).toEqual([null, null])
  })

  it('finds none in other code, in words, or where a block doesn’t end', () => {
    for (const text of [block('const a = 1'), code, `\`\`\`\n${code}`, `\`${code}\``, block(code.replace('@name', '@nome')), block(code.replace('// End', '')), '']) expect(findExtension(text)).toBeNull()
  })
})

describe('a message with an extension in it', () => {
  const CLAIMS = '/** @name Big */\n'

  it('gives the same code to who gets it, whatever is in there', () => {
    const line = fc.oneof(fc.constantFrom('```', '`````', '~~~', '// End', '> a', '│ b', '  x', 'js', '', '@room', '\ufeff', 'a\u202eb', '/** @name Other */', '\u2028', 'x\ry', '``\ue000`', '|a|b|', '[a](https://x.example)'), fc.string({unit: 'binary', maxLength: 12}).filter(text => !/[\r\n]/.test(text)))
    fc.assert(fc.property(fc.array(line, {maxLength: 12}), lines => {
      const code = (CLAIMS + lines.join('\n')).trimEnd()
      const [found, ...others] = extensionsIn(messageWith(code)!)
      expect(others).toEqual([])
      expect([code, `${code}\n// End`]).toContain(found.slice(0, -1))
      const {formatted, mentions, mentions_room} = toOutgoing({body: messageWith(code)!})
      expect([formatted!.split('<pre>').length, formatted!.endsWith('</code></pre>'), mentions, mentions_room], 'one block, and nobody is called').toEqual([2, true, [], false])
    }), {numRuns: 300})
  })

  it('says only that it’s an extension, besides the code', () => {
    expect(messageWith(`${CLAIMS}export default 1\n\n`)).toBe('An extension for achat:\n\n```\n/** @name Big */\nexport default 1\n// End\n```')
    expect(messageWith(`${CLAIMS}${'x()\n'.repeat(200_000)}`)!.length, 'as many lines as a file may have').toBeGreaterThan(800_000)
    expect(messageWith(`${CLAIMS}// End.`)).toContain('*/\n// End.\n```')
    expect(messageWith('export default 1'), 'nobody could turn it on').toBeNull()
  })
})

it('puts long code into boxes of their own, each far below what a browser can lay out, and leaves out nothing', () => {
  const boxesOf = (code: string) => inBoxes(inStretches(code))
  expect(boxesOf('x()\r'.repeat(20_000)), 'each of these ends a line, too').toMatchObject({isOnPage: false, rows: 20_000})
  expect(boxesOf('x()\n'.repeat(9000))).toMatchObject({isOnPage: true, boxes: {length: 1}})
  expect(boxesOf('x()\n'.repeat(20_000))).toMatchObject({isOnPage: false, boxes: {length: 1}})
  const code = 'x\n'.repeat(1_200_000)
  const {boxes} = boxesOf(code)
  expect([boxes.length, boxes.flat().map(({text}) => text).join('') === code]).toEqual([3, true])
  for (const box of boxes) expect(box.reduce((sum, {rows}) => sum + rows, 0)).toBeLessThanOrEqual(500_000)
  expect(boxesOf('').boxes).toHaveLength(1)
})

it('names very much blank space, which would hide what comes after it, and leaves out none of it', () => {
  const named = (code: string) => {
    const all = inStretches(code)
    expect(all.map(({text}) => text).join('') === code).toBe(true)
    return all.map(({text, blank, goesOn}) => [blank ?? text, goesOn])
  }
  expect(named(`ok()\n${' '.repeat(3_000_000)}evil()`)).toEqual([['ok()\n', false], ['3,000,000 spaces', false], ['evil()', true]])
  expect(named(`ok()${'\n'.repeat(5000)}evil()`)).toEqual([['ok()', false], ['5,000 empty lines', true], ['evil()', false]])
  expect(named(` ${'\t '.repeat(600)}`)).toEqual([['1,201 blank characters', false]])
  // What follows runs, and isn't part of the comment.
  const blank = ' '.repeat(1000)
  expect(named(`// a\n\n${blank}evil()`)).toEqual([['// a', false], ['1,002 blank characters, with 2 line ends among them', true], ['evil()', false]])
  expect(named(`// a\n${'\t'.repeat(1000)}evil()`)).toEqual([['// a', false], ['1,001 blank characters, with a line end among them', true], ['evil()', false]])
  expect(named(`// a${blank}\r${blank}evil()`).at(-1)).toEqual(['evil()', false])
  expect(named(`// a${blank}harmless()`)).toEqual([['// a', false], ['1,000 spaces', true], ['harmless()', true]])
  expect(named(`// a${blank}\r${blank}${'x '.repeat(5100)}`).map(([, goesOn]) => goesOn)).toEqual([false, true, false, true])
  expect(named(`a${' '.repeat(999)}b`)).toHaveLength(1)
})
