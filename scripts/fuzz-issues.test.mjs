// @vitest-environment node
import {expect, it} from 'vitest'
import {planIssues, readFinds, writeIssues} from './fuzz-issues.mjs'

const RUN = 'https://github.com/x/y/actions/runs/1'
const find = (name, text = 'It failed.') => ({name, text})

it('has an issue for each test, and a comment only where one is open for the same test', () => {
  const open = [{number: 5, title: 'Sync brake: many requests. Random test “asks seldom”'}, {number: 6, title: 'Random test fails: “asks”'}]
  expect(planIssues([find('asks seldom'), find('keeps all of it'), find('asks')], open, RUN)).toMatchObject([
    {number: 5}, {number: null, title: 'Random test fails: “keeps all of it”'}, {number: 6},
  ])
})

it('says once what several parts of a run say about the same', () => {
  const [only, ...others] = planIssues([find('a', 'First.'), find('a', 'Second.')], [], RUN)
  expect(others).toEqual([])
  for (const part of [RUN, 'https://github.com/x/y/blob/main/docs/fuzzing.md', 'First.', 'Second.']) expect(only.body).toContain(part)
})

it('finds the issue again of a test whose name is too long for a title', () => {
  const long = find('word '.repeat(80))
  const [{title}] = planIssues([long], [], RUN)
  expect(title.length).toBeLessThanOrEqual(256)
  expect(planIssues([long], [{number: 7, title}], RUN)).toMatchObject([{number: 7}])
})

it('doesn’t take a name that another one quotes for its own', () => {
  const [{title}] = planIssues([find('an off or “ask again” ends it')], [], RUN)
  expect(planIssues([find('ask again'), find('an off or “ask again” ends it')], [{number: 8, title}], RUN)).toMatchObject([{number: null}, {number: 8}])
})

it('loses no find when GitHub refuses something, and says what it refused', () => {
  const tryWith = refuses => {
    const written = []
    const errors = writeIssues([find('one', 'First.'), find('two', 'Second.'), find('three', 'Third.')], RUN, (args, input) => {
      if (refuses(args)) throw new Error('refused')
      if (args[1] === 'list') return '[{"number": 9, "title": "“three”"}]'
      written.push([args.slice(0, 3).join(' '), input?.split('\n').at(-1)])
    })
    return {written: written.filter(([what]) => what.startsWith('issue')), errors: errors.length}
  }
  const [one, two, three] = [['issue create --title', 'First.'], ['issue create --title', 'Second.'], ['issue comment 9', 'Third.']]
  expect(tryWith(() => false)).toEqual({written: [one, two, three], errors: 0})
  expect(tryWith(args => args[0] === 'label')).toEqual({written: [one, two, three], errors: 1})
  expect(tryWith(args => args.some(each => each.includes('“two”')))).toEqual({written: [one, three], errors: 1})
  expect(tryWith(args => args[1] === 'list')).toEqual({written: [one, two, ['issue create --title', 'Third.']], errors: 1})
})

it('says so when a report is cut off or there is none, and keeps the others', () => {
  expect(readFinds({'1.json': '[{"na', '2.json': JSON.stringify([find('one')])})).toMatchObject([{text: expect.stringContaining('1.json')}, {name: 'one'}])
  expect(readFinds({})).toMatchObject([{text: expect.stringContaining('no part')}])
})
