// @vitest-environment node
import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {messageLink} from '@/chat/address'
import {toHtml} from '../../shared/markdown'
import {linkedMessages} from './request'
import {CLAUDE, ROOM} from './world.testing'

const words = fc.array(fc.constantFrom('hi', '(see', 'that)', '“so”', '*bold*', '1.', '\n', '…', '%24b', '$c', 'https://a.x/$d', '🍄'), {maxLength: 6}).map(all => all.join(' '))
const id = fc.array(fc.constantFrom(...'abcXYZ019_-+/'), {minLength: 1, maxLength: 43}).map(all => `$${all.join('')}`)

fuzz('finds the messages of its room that achat’s own links lead to, whatever is around them, and no other', 300, fc.property(words, id, words, id, words, (before, own, between, other, after) => {
  const body = `${before} ${messageLink(ROOM, own, 'x')} ${between} ${messageLink('!other:x', other, 'x')} ${after}`
  const formatted = toHtml(body)
  expect(linkedMessages({msgtype: 'm.text', body, ...(formatted && {format: 'org.matrix.custom.html', formatted_body: formatted})}, CLAUDE, ROOM)).toEqual([own])
}))
