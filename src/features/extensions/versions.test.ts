import {expect, it} from 'vitest'
import {formatDate} from '@/app/dates'
import type {ExtensionCode} from '@/chat/api'
import {isFromSame, isNextOf, nameOfBefore} from './versions'
import * as texts from './texts'

const from = {id: '@claude:x', name: 'Claude', isChanged: false, isSure: true, sentAt: 10}

it('takes only the same sender for the same, and only when both are sure', () => {
  expect(isFromSame(from, {...from, name: 'Claude, renamed'})).toBe(true)
  const others = [{...from, id: '@bob:x'}, {...from, isSure: false}, null]
  expect(others.flatMap(other => [isFromSame(from, other), isFromSame(other, from)])).toEqual([false, false, false, false, false, false])
})

it('names the version before by the day of its message, if that tells it from the one they have', () => {
  const [day, later, now] = [new Date(2026, 11, 29, 9), new Date(2026, 11, 29, 22), new Date(2027, 0, 1)].map(Number)
  const named = texts.versionFrom(formatDate(day, now))
  expect(named).toContain('29')
  const sentOn = (sentAt: number | undefined, isChanged = false) => ({...from, sentAt, isChanged})
  expect([sentOn(now), sentOn(undefined), null, undefined].map(theirs => nameOfBefore(sentOn(day), theirs, now))).toEqual(Array(4).fill(named))
  expect([0, 8.65e15, NaN].map(at => nameOfBefore(sentOn(at), sentOn(now), now)), 'no day that anybody means').toEqual(Array(3).fill(texts.versionHadBefore))
  const unclear = [nameOfBefore(sentOn(day), sentOn(later), now), nameOfBefore(sentOn(day, true), sentOn(now), now), nameOfBefore(sentOn(undefined), sentOn(now), now), nameOfBefore(null, sentOn(now), now)]
  expect(unclear).toEqual(Array(4).fill(texts.versionHadBefore))
})

const old: ExtensionCode = {source: 'old', name: 'x', hash: 'old', version: 'v1', size: 1, isAsWritten: true, after: null, afterId: null, writtenBy: 'Ann', writer: {id: '@ann:x', mine: false}, encrypted: true, addedBy: null, mayStillChange: true, trustIssue: null}
const next: ExtensionCode = {...old, source: 'new', hash: 'new', version: 'v2', after: 'v1'}
const issue = {text: 'Not sure', level: 'warning'} as const
it('takes only what surely comes right after what they had, from the same person, for the next version', () => {
  expect(isNextOf('old', old, next)).toBe(true)
  const others: [string, Partial<ExtensionCode>, Partial<ExtensionCode>][] = [
    ['another one before it', {}, {after: 'v0'}], ['none before it', {}, {after: null}], ['other code than what was on', {hash: 'x'}, {}],
    ['somebody else', {}, {writer: {id: '@bob:x', mine: false}}], ['not encrypted', {}, {encrypted: false}], ['not encrypted before', {encrypted: false}, {}],
    ['a warning', {}, {trustIssue: issue}], ['a warning before', {trustIssue: issue}, {}], ['put there by another one', {}, {addedBy: 'Bob'}], ['who may not any more', {}, {mayStillChange: false}], ['a message that says something else', {}, {isAsWritten: false}],
  ]
  expect(others.filter(([, before, now]) => isNextOf('old', {...old, ...before}, {...next, ...now})).map(([what]) => what)).toEqual([])
})
