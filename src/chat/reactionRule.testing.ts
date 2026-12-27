import {vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createReactionRule, firstRules} from './reactionRule'

export const ME = '@me:x'
export interface Rule {rule_id: string; enabled?: boolean; default?: boolean; actions: unknown[]; conditions?: object[]}
export const muted = (roomId: string): Rule => ({rule_id: roomId, enabled: true, default: false, actions: [], conditions: [{kind: 'event_match', key: 'room_id', pattern: roomId}]})
const DEFAULTS: Rule[] = [{rule_id: '.m.rule.master', enabled: false, default: true, actions: []}, {rule_id: '.m.rule.reaction', enabled: true, default: true, actions: [], conditions: [{kind: 'event_match', key: 'type', pattern: 'm.reaction'}]}]

/** The part of a server that keeps push rules, as Synapse does it: what's written comes first, and keeps its switch, which others may turn on. */
export const createServer = (own: Rule[] = [], {keepsSwitch = true} = {}) => {
  const server = {
    own: structuredClone(own),
    /** What a device waits for before a request is done, and before it hears of it. */
    wait: async () => {},
    writes: 0,
    content: () => ({global: {override: [DEFAULTS[0], ...server.own, DEFAULTS[1]], underride: []}}),
    put: (rule: Rule) => {
      const enabled = keepsSwitch ? server.own.find(({rule_id: id}) => id === rule.rule_id)?.enabled ?? true : true
      server.own = [{default: false, ...rule, enabled}, ...server.own.filter(({rule_id: id}) => id !== rule.rule_id)]
    },
    /** Another device or app of the same person. */
    device: () => {
      const request = <Given, Answer>(does: (given: Given) => Answer) => async (given: Given) => {
        await server.wait()
        const answer = structuredClone(does(given))
        await server.wait()
        return answer
      }
      const write = <Given>(does: (given: Given) => void) => request((given: Given) => {
        server.writes++
        does(given)
        return null
      })
      const change = (id: string, to: Partial<Rule>) => {
        if (!server.own.some(({rule_id}) => rule_id === id)) throw new Error('M_NOT_FOUND')
        server.own = server.own.map(rule => (rule.rule_id === id ? {...rule, ...to} : rule))
      }
      const {engine, emit} = fakeEngine({
        account: {data: request(() => server.content())},
        notifications: {
          addPushRule: write(({rule}: {rule: Rule}) => server.put(rule)),
          setPushRuleActions: write(({rule_id: id, actions}: {rule_id: string; actions: unknown[]}) => change(id, {actions})),
          setPushRuleEnabled: write(({rule_id: id, enabled}: {rule_id: string; enabled: boolean}) => change(id, {enabled})),
          deletePushRule: write(({rule_id: id}: {rule_id: string}) => { server.own = server.own.filter(({rule_id}) => rule_id !== id) }),
        },
      })
      const changed = vi.fn()
      return {...createReactionRule({engine, userId: ME, changed, onDispose: () => {}} as unknown as ChatCore), changed, emit}
    },
    /** What the server does with a reaction that says it's for this person, in a room. */
    notifies: (roomId: string, to = ME): boolean => {
      const event: Record<string, unknown> = {type: 'm.reaction', room_id: roomId, 'content.dev\\.achat\\.reacts_to': to}
      const matches = ({conditions = []}: Rule) => (conditions as {key: string; pattern?: string; value?: string}[]).every(({key, pattern, value}) => event[key] === (pattern ?? value))
      return firstRules(server.content())!.map(rule => rule as unknown as Rule).find(rule => rule.enabled && matches(rule))!.actions.includes('notify')
    },
  }
  return server
}
