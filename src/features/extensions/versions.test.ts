import {expect, it} from 'vitest'
import {formatDate} from '@/app/dates'
import type {ExtensionCode, OwnExtension} from '@/chat/api'
import {isSameCode} from '../../../shared/extension'
import {isFromSame, isNextOf, nameOfBefore, standingOf, type Standing} from './versions'

const CODE = '/** @name Quiet */\nexport default () => []\n// End\n'
const sent = {senderId: '@claude:x', mine: false, sentAt: 10, edited: false}
const from = {id: '@claude:x', name: 'Claude', isChanged: false, isSure: true, sentAt: 10}

it.each<[string, Partial<typeof sent>, OwnExtension['from'], string | null, Standing]>([
  ['the same code', {}, from, CODE, 'same'],
  ['the same without the line that it got when it was sent', {}, null, CODE.replace('// End\n', ''), 'same'],
  ['the same, from somebody else', {senderId: '@bob:x'}, from, CODE, 'same'],
  ['sent later', {sentAt: 11}, from, 'other', 'newer'],
  ['sent earlier', {sentAt: 9}, from, 'other', 'older'],
  ['the one they have, which they changed', {}, {...from, isChanged: true}, 'other', 'changed'],
  ['the one they have, which its sender changed', {edited: true}, {...from, isChanged: true}, 'other', 'newer'],
  ['the one they have, whose code isn’t here', {}, from, null, 'newer'],
  ['from somebody else', {senderId: '@bob:x', sentAt: 11}, from, 'other', 'another'],
  ['from oneself, who can have changed it', {senderId: '@me:x', mine: true, sentAt: 11}, from, 'other', 'newer'],
  ['when nobody knows whose they have', {sentAt: 11}, null, 'other', 'another'],
  ['from oneself, when nobody knows whose they have', {senderId: '@me:x', mine: true}, null, 'other', 'unsure'],
  ['when nobody knows since when they have it', {sentAt: 11}, {...from, sentAt: undefined}, 'other', 'unsure'],
])('says what a message has: %s', (_, over, theirs, have, standing) => {
  expect(standingOf(have !== null && isSameCode(have, CODE), {...sent, ...over}, {from: theirs})).toBe(standing)
})

it('takes only the same sender for the same, and only when both are sure', () => {
  expect(isFromSame(from, {...from, name: 'Claude, renamed'})).toBe(true)
  const others = [{...from, id: '@bob:x'}, {...from, isSure: false}, null]
  expect(others.flatMap(other => [isFromSame(from, other), isFromSame(other, from)])).toEqual([false, false, false, false, false, false])
})

it('names the version before by the day of its message, if that tells it from the one they have', () => {
  const [day, later, now] = [new Date(2026, 11, 29, 9), new Date(2026, 11, 29, 22), new Date(2027, 0, 1)].map(Number)
  const named = `the version from ${formatDate(day, now)}`
  expect(named).toContain('29')
  const sentOn = (sentAt: number | undefined, isChanged = false) => ({...from, sentAt, isChanged})
  expect([sentOn(now), sentOn(undefined), null, undefined].map(theirs => nameOfBefore(sentOn(day), theirs, now))).toEqual(Array(4).fill(named))
  expect([0, 8.65e15, NaN].map(at => nameOfBefore(sentOn(at), sentOn(now), now)), 'no day that anybody means').toEqual(Array(3).fill('the version you had before'))
  const unclear = [nameOfBefore(sentOn(day), sentOn(later), now), nameOfBefore(sentOn(day, true), sentOn(now), now), nameOfBefore(sentOn(undefined), sentOn(now), now), nameOfBefore(null, sentOn(now), now)]
  expect(unclear).toEqual(Array(4).fill('the version you had before'))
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
