// @vitest-environment node
import {expect, it} from 'vitest'
import {planIssues} from './fuzz-issues.mjs'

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
