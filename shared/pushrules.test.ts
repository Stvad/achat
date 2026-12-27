import {describe, expect, it} from 'vitest'
import {keepRules} from './pushrules'
import {createServer, NEW, ours, ROOM, type Rule} from './pushrules.testing'

describe('Claude’s push rules', () => {
  it('are made for one room, and what would push everything else is turned off', async () => {
    const {rules, written, call} = createServer(NEW)
    await keepRules(call, ROOM)
    expect(ours(rules).map(({rule_id: id}) => id).sort()).toEqual(['dev.achat.approve', 'dev.achat.ask', 'dev.achat.thread', 'dev.achat.transcript'])
    for (const {conditions} of ours(rules)) expect(conditions).toContainEqual({kind: 'event_match', key: 'room_id', pattern: ROOM})
    expect(rules.underride.map(({rule_id: id, enabled}) => [id, enabled])).toEqual([['.m.rule.call', true], ['.m.rule.room_one_to_one', false], ['.m.rule.message', false]])
    expect(written).toHaveLength(6)
  })

  it('stay as they are if nothing differs, in whatever order the homeserver has their fields', async () => {
    const {written, call} = createServer(NEW)
    await keepRules(call, ROOM)
    written.length = 0
    const backwards = (_: string, value: unknown) => (typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).reverse()) : value)
    for (const inOrder of [(_: string, value: unknown) => value, backwards]) await keepRules(async (...given) => JSON.parse(JSON.stringify(await call(...given) ?? null), inOrder), ROOM)
    expect(written).toEqual([])
  })

  it.each<[string, (rules: Record<string, Rule[]>) => void, string[]]>([
    ['one is missing', rules => { rules.override = rules.override.filter(({rule_id: id}) => id !== 'dev.achat.transcript') }, ['PUT override/dev.achat.transcript']],
    ['one says something else', rules => { ours(rules).find(({rule_id: id}) => id === 'dev.achat.ask')!.conditions = [] }, ['PUT override/dev.achat.ask']],
    ['one does nothing', rules => { ours(rules).find(({rule_id: id}) => id === 'dev.achat.ask')!.actions = [] }, ['PUT override/dev.achat.ask']],
    ['one is turned off', rules => { ours(rules).find(({rule_id: id}) => id === 'dev.achat.ask')!.enabled = false }, ['PUT override/dev.achat.ask/enabled']],
    ['everything is pushed again', rules => { rules.underride[2].enabled = true }, ['PUT underride/.m.rule.message/enabled']],
  ])('are put right when %s, and only what differs', async (_, spoil, expected) => {
    const {rules, written, call} = createServer(NEW)
    await keepRules(call, ROOM)
    const before = structuredClone(rules)
    spoil(rules)
    written.length = 0
    await keepRules(call, ROOM)
    expect(written).toEqual(expected)
    expect(new Set(rules.override)).toEqual(new Set(before.override))
    expect(rules.underride).toEqual(before.underride)
  })

  it('move with the room', async () => {
    const {rules, call} = createServer(NEW)
    await keepRules(call, '!before:x')
    await keepRules(call, ROOM)
    expect(ours(rules)).toHaveLength(4)
    expect(JSON.stringify(rules)).not.toContain('!before:x')
  })

  it('aren’t written if the homeserver’s answer makes no sense, nor is a default rule that it doesn’t have', async () => {
    for (const answer of [null, {}, {override: 'x', underride: []}, {override: []}]) {
      const written: string[] = []
      await expect(keepRules(async (method, path) => (method === 'GET' ? answer : void written.push(path)), ROOM)).rejects.toThrow('push rules')
      expect(written).toEqual([])
    }
    const {written, call} = createServer({override: [], underride: []})
    await keepRules(call, ROOM)
    expect(written.filter(path => path.includes('underride'))).toEqual([])
  })
})
