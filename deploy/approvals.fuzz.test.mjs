// @vitest-environment node
import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '../src/fuzz.testing'
import {readApprovals} from './deploy.mjs'

// Everyone in the group chat can write anything into the history that this reads. Only a ✅ from an
// admin on a message of Claude's counts, and nothing that others write can stop it from being read.

const [CLAUDE, ADMIN, FRIEND] = ['@claude:x', '@admin:x', '@friend:x']
const anything = fc.anything({withNullPrototype: false})
const id = fc.constantFrom('$0', '$1', '$2', '$3')
const relation = fc.oneof({weight: 5, arbitrary: fc.record({
  rel_type: fc.oneof({weight: 6, arbitrary: fc.constantFrom('m.annotation', 'm.annotation', 'm.replace')}, anything), event_id: fc.oneof({weight: 6, arbitrary: id}, anything),
  key: fc.oneof({weight: 6, arbitrary: fc.constantFrom('✅', '✅\uFE0F', '👍')}, anything),
}, {requiredKeys: []})}, anything)
const content = fc.oneof({weight: 8, arbitrary: fc.record({
  msgtype: fc.oneof({weight: 6, arbitrary: fc.constant('m.text')}, anything), body: anything, formatted_body: anything, 'm.relates_to': relation,
}, {requiredKeys: ['msgtype']})}, anything)
const events = fc.array(fc.record({
  type: fc.constantFrom('m.room.message', 'm.reaction', 'm.reaction'), sender: fc.constantFrom(CLAUDE, ADMIN, FRIEND), content, unsigned: fc.option(anything, {nil: undefined}),
}), {maxLength: 10}).map(all => all.map((event, i) => ({...event, event_id: `$${i}`})))

fuzz('takes only an admin’s ✅ on Claude’s own, plain and unchanged words', 500, fc.property(events, all => {
  const approved = readApprovals(all, {CLAUDE, ADMINS: `${ADMIN}, @other:x`})
  for (const words of approved) {
    const message = all.find(event => event.content === words)
    expect([message.sender, message.type, words.msgtype, 'formatted_body' in words]).toEqual([CLAUDE, 'm.room.message', 'm.text', false])
    const about = all.map(event => ({...event, relation: event.content?.['m.relates_to']})).filter(event => event.relation?.event_id === message.event_id)
    expect(about.some(({type, sender, relation: {rel_type: kind, key}}) => type === 'm.reaction' && sender === ADMIN && kind === 'm.annotation' && (key === '✅' || key === '✅\uFE0F'))).toBe(true)
    expect(about.some(({relation: {rel_type: kind}}) => kind === 'm.replace')).toBe(false)
  }
}))
