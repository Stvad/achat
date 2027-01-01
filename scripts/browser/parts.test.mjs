// @vitest-environment node
import fc from 'fast-check'
import {expect, it} from 'vitest'
import {fuzz} from '../../src/fuzz.testing.ts'
import {browsersOf, partOf} from './parts.mjs'

const job = (scenario, browserName = 'webkit') => ({browserName, scenario})
const names = jobs => jobs.map(({scenario}) => scenario)
const allParts = (jobs, parts, times) => Array.from({length: parts}, (_, i) => partOf(jobs, `${i + 1}/${parts}`, times))

it('makes parts that take equally long, each with its longest first', () => {
  const times = {webkit: {a: 10, b: 20, c: 30, d: 100, e: 40}}
  expect(allParts(['a', 'b', 'c', 'd', 'e'].map(name => job(name)), 2, times).map(names)).toEqual([['d'], ['e', 'c', 'b', 'a']])
})

it('goes by the times of the browser', () => {
  const times = {webkit: {a: 1, b: 2}, chromium: {a: 2, b: 1}}
  expect(names(partOf([job('a'), job('b')], '1/1', times))).toEqual(['b', 'a'])
  expect(names(partOf([job('a', 'chromium'), job('b', 'chromium')], '1/1', times))).toEqual(['a', 'b'])
})

it('starts one that nobody has timed yet right away, as if it were the longest', () => {
  const times = {webkit: {a: 10, b: 50, gone: 60}}
  expect(names(partOf([job('a'), job('b'), job('new')], '1/1', times))).toEqual(['new', 'b', 'a'])
  expect(names(partOf([job('a'), job('b')], '1/1', {}))).toEqual(['a', 'b'])
})

it('refuses a part that there isn’t, which would leave everything out', () => {
  for (const part of ['0/3', '4/3', '1', '1/0', '1/3/5', 'x/3', '1.5/3', '']) expect(() => partOf([job('a')], part, {}), part).toThrow('no part')
})

it('runs a scenario in the browsers that it names, and in both if it names none', () => {
  const said = line => browsersOf(`// About something.\n${line}\nexport const run = async () => {}\n`)
  expect(said('')).toEqual(['chromium', 'webkit'])
  expect([said("export const browsers = ['webkit']"), said("export const browsers = ['chromium'] // no other can"), said("export const browsers = ['chromium', 'webkit']")])
    .toEqual([['webkit'], ['chromium'], ['chromium', 'webkit']])
})

it('refuses what it can’t read, or a scenario could run nowhere, or in both for nothing', () => {
  for (const line of ['export const browsers = []', "export const browsers = ['safari']", 'export const browsers = ["webkit"]', "export const browsers = new Set(['webkit'])", "export {browsers} from './other.mjs'"])
    expect(() => browsersOf(line), line).toThrow()
})

const NAMES = ['a', 'b', 'c', 'd', 'new']
const someJobs = fc.array(fc.record({browserName: fc.constantFrom('chromium', 'webkit'), scenario: fc.constantFrom(...NAMES)}), {maxLength: 40})
const someTimes = fc.dictionary(fc.constantFrom('chromium', 'webkit'), fc.dictionary(fc.constantFrom(...NAMES), fc.integer({min: 0, max: 100})))
fuzz('gives each job to exactly one part, in whatever order each machine lists them', 200, fc.property(
  someJobs.chain(jobs => fc.tuple(fc.constant(jobs.map((each, n) => ({...each, n}))), fc.integer({min: 1, max: 9}), someTimes)),
  ([jobs, parts, times]) => {
    expect(allParts(jobs, parts, times).flat().map(({n}) => n).sort((a, b) => a - b)).toEqual(jobs.map(({n}) => n))
    const which = list => list.map(({browserName, scenario}) => `${browserName} ${scenario}`)
    expect(allParts([...jobs].reverse(), parts, times).map(which)).toEqual(allParts(jobs, parts, times).map(which))
  },
))
