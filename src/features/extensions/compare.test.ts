import {describe, expect, it} from 'vitest'
import {compare, nearChanges, type Part} from './compare'

const lines = (n: number, of = (i: number) => `line ${i}`) => Array.from({length: n}, (_, i) => of(i))
/** As somebody reads it. */
const read = (before: string, now: string) => compare(before, now)?.flatMap(part => part.lines.map(line => `${{same: ' ', gone: '-', new: '+'}[part.kind]}${line}`)) ?? null

it('says which lines are gone and which are new, a changed one as both', () => {
  expect(read('a\nb\nc\nd', 'a\nB\nc\nd\ne')).toEqual([' a', '-b', '+B', ' c', ' d', '+e'])
})
it('shows what moved in both places', () => {
  expect(read('one\ntwo\nthree\nfour', 'two\nthree\nfour\none')).toEqual(['-one', ' two', ' three', ' four', '+one'])
})
it('takes spaces, line ends and characters that can’t be seen for changes', () => {
  expect(read('a\nlong enough\nb', 'a \nlong enough\r\nb\u200b')).toBeNull()
  expect(read('a\nlong enough to be left\nb', 'a \nlong enough to be left\nb\u200b')).toEqual(['-a', '+a ', ' long enough to be left', '-b', '+b\u200b'])
})

describe('leaves it to all of the code where a comparison would hide more than it shows', () => {
  const same = lines(200).join('\n')
  it.each([
    ['nearly nothing is left', 'a\nb\nc\nsame', `${lines(20).join('\n')}\nsame`],
    ['a line is too long to find anything in', `${same}\n${'x'.repeat(401)}`, `${same}\ny`],
    ['the same in the new version', `${same}\ny`, `${same}\n${'x'.repeat(401)}`],
    ['there’s too much, and nothing to go by', lines(2100, i => `line ${i % 50}`).join('\n'), lines(2100, i => `line ${i * 7 % 50}`).join('\n')],
  ])('%s', (_, before, now) => expect(compare(before, now)).toBeNull())
  it('but not for a long line that stays', () => expect(compare(`${'x'.repeat(401)}\na`, `${'x'.repeat(401)}\nb`)).not.toBeNull())
})

describe('large code', () => {
  const ROWS = 60_000
  const row = (i: number) => (i % 3 ? `  const value${i} = ${i}` : '}')
  it('shows only what changed, however far apart that is', () => {
    const changed = new Map([[1, 'first'], [ROWS / 2 + 1, 'middle'], [ROWS - 2, 'last']])
    const parts = compare(lines(ROWS, row).join('\n'), lines(ROWS, i => changed.get(i) ?? row(i)).join('\n'))!
    expect(parts.filter(({kind}) => kind !== 'same')).toEqual([...changed].flatMap(([i, line]) => [{kind: 'gone', lines: [row(i)]}, {kind: 'new', lines: [line]}]))
  })
  it('gives up on code that’s made to take long', () => {
    // Only the last line is there once. In what's before it, that's then so of the one before, and so on.
    const nested = (between: string) => lines(6000).flatMap((line, i, all) => (i ? [line, between, all[i - 1], between] : [line, between])).join('\n')
    expect(compare(nested('y'), nested('z'))).toBeNull()
  })
  it('leaves it to all of the code if it had to draw too much at once', () => {
    const [before, now] = [['a', ...lines(20)], ['b', ...lines(20)]]
    const withLine = (line: string) => compare([line, ...before].join('\n'), [line, ...now].join('\n'))
    expect([withLine('x'.repeat(10_000)), withLine('x'.repeat(10_001))].map(Boolean)).toEqual([true, false])
    expect([withLine('\u200b'.repeat(1000)), withLine('\u200b'.repeat(1001))].map(Boolean)).toEqual([true, false])
    expect(compare([...before, 'x'.repeat(10_001)].join('\n'), [...now, 'x'.repeat(10_001)].join('\n')), 'far from any change').not.toBeNull()
  })
  it('leaves it to all of the code if blank space would hide what comes after it', () => {
    const before = lines(200)
    const withBlank = (...blank: string[]) => compare(before.join('\n'), [...before.slice(0, 100), 'ok()', ...blank, 'evil()', ...before.slice(100)].join('\n'))
    expect([withBlank(...Array(900).fill('')), withBlank(...Array(1100).fill('')), withBlank(...Array(4).fill(' '.repeat(300)))].map(Boolean)).toEqual([true, false, false])
  })
  it('leaves much that’s only new to all of the code, in no time', () => {
    const [before, now] = [lines(10), [...lines(10), ...lines(1_000_000, i => `new ${i}`)]].map(all => all.join('\n'))
    expect([compare(before, now), compare(now, before)]).toEqual([null, null])
  })
  it('shows a stretch that moved in both places', () => {
    const [start, moved, end] = [lines(5000), lines(2000, i => `moved ${i}`), lines(5000, i => `after ${i}`)]
    const parts = compare([...moved, ...start, ...end].join('\n'), [...start, ...moved, ...end].join('\n'))!
    expect(parts.map(({kind, lines: {length}}) => [kind, length])).toEqual([['gone', 2000], ['same', 5000], ['new', 2000], ['same', 5000]])
  })
})

describe('what’s far from any change', () => {
  const at = (changed: number, n = 20) => nearChanges(compare(lines(n).join('\n'), lines(n, i => (i === changed ? 'other' : `line ${i}`)).join('\n'))!)
  it('is left out, with how much it is', () => {
    const [before, near, after] = at(10)
    expect([before, after]).toEqual([{leftOut: 7}, {leftOut: 6}])
    expect((near as readonly Part[]).map(part => part.lines)).toEqual([['line 7', 'line 8', 'line 9'], ['line 10'], ['other'], ['line 11', 'line 12', 'line 13']])
  })
  it('is shown if it’s only one line', () => {
    expect(at(4)[0]).toMatchObject([{kind: 'same', lines: lines(4)}, {}, {}, {}])
    expect(at(5)[0]).toEqual({leftOut: 2})
  })
})
