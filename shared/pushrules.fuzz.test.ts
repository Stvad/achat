import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '../src/fuzz.testing'
import {keepRules} from './pushrules'
import {createServer, ours, ROOM, type Rule} from './pushrules.testing'

const id = fc.constantFrom('dev.achat.ask', 'dev.achat.thread', 'dev.achat.transcript', 'dev.achat.approve', 'dev.achat.old', 'mine', '.m.rule.master', '.m.rule.message', '.m.rule.room_one_to_one', '.m.rule.call')
const rule = fc.record({rule_id: id, enabled: fc.boolean(), actions: fc.constantFrom(['notify'], [], ['dont_notify']), conditions: fc.constantFrom(undefined, [], [{kind: 'event_match', key: 'room_id', pattern: ROOM}])}, {requiredKeys: ['rule_id', 'enabled']})
const list = fc.uniqueArray(rule, {selector: one => one.rule_id, maxLength: 6})

fuzz('leaves every rule alone that isn’t its own, whatever was there, and is done after one time', 200, fc.asyncProperty(list, list, async (override, underride) => {
  const {rules, written, call} = createServer({override, underride})
  await keepRules(call, ROOM)
  const isOthers = ({rule_id: name}: Rule) => !/^dev\.achat\.(ask|thread|transcript|approve)$/.test(name)
  const isKept = ({rule_id: name}: Rule) => !['.m.rule.message', '.m.rule.room_one_to_one'].includes(name)
  expect(rules.override.filter(isOthers)).toEqual(override.filter(isOthers))
  expect(rules.underride.filter(isKept)).toEqual(underride.filter(isKept))
  expect(ours(rules).filter(one => !isOthers(one)).map(({enabled, actions}) => [enabled, actions])).toEqual(Array.from({length: 4}, () => [true, ['notify']]))
  written.length = 0
  await keepRules(call, ROOM)
  expect(written).toEqual([])
}))
