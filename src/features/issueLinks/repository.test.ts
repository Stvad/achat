import {expect, it} from 'vitest'
import {findRepository, ISSUE, toRepository} from './repository'

const numbers = (text: string) => [...text.matchAll(ISSUE)].map(([, number]) => number)

it.each([
  ['#17', ['17']], ['see #17, #18 and (#19).', ['17', '18', '19']], ['fixed in #5!', ['5']], ['“#6”', ['6']], ['is it #7?', ['7']],
  ['#17/#18+#19-#20', ['17', '18', '19', '20']], ['„#6“, （#7）', ['6', '7']],
  ['PR#17', []], ['a#17b', []], ['#17b', []], ['#17é', []], ['é#17', []], ['# 17', []], ['#', []], ['#0', []], ['#017', []], ['##17', []],
  ['example.com/#17', []], ['example.com/#a/#17', []], ['page.html#17', []], ['&#17;', []], ['#3.5', []], ['#1,000', []], ['#12345678', []], ['#fff', []], ['#1_a', []],
])('finds in %j the issues %j', (text, found) => expect(numbers(text)).toEqual(found))

it.each([
  ['some-one/a.b_c', 'some-one/a.b_c'], [' https://github.com/some-one/app ', 'some-one/app'], ['github.com/some-one/app/issues/12?x#y', 'some-one/app'],
  ['https://github.com/some-one/app.git', 'some-one/app'], ['some-one', null], ['', null], ['https://evil.example/some-one/app', null], ['some one/app', null],
])('takes %j for the repository %j', (typed, found) => expect(findRepository(typed)).toBe(found))

it.each([['a/..'], ['a/.'], ['../b'], ['a/b/../../c'], ['a/b?c'], ['a/b#c'], ['a/b\n'], ['@evil.example/x'], ['/a'], [{}], [null], [['a/b']]])('doesn’t trust %j', value =>
  expect(toRepository(value)).toBeNull())
