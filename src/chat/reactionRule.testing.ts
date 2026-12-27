import {vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createReactionRule, firstRules} from './reactionRule'

export const ME = '@me:x'
export interface Rule {rule_id: string; enabled?: boolean; default?: boolean; actions: unknown[]; conditions?: object[]}
export const muted = (roomId: string): Rule => ({rule_id: roomId, enabled: true, default: false, actions: [], conditions: [{kind: 'event_match', key: 'room_id', pattern: roomId}]})
/** One that lets somebody through, whatever is below it. */
export const exception: Rule = {rule_id: 'boss', enabled: true, default: false, actions: ['notify', {set_tweak: 'highlight'}], conditions: [{kind: 'event_match', key: 'sender', pattern: '@boss:x'}]}
/** As the engine makes them for a room that notifies of everything. */
export const silenced = (type: string): Rule => ({rule_id: `moe.sable.suppress.${type}`, enabled: true, default: false, actions: [], conditions: [{kind: 'event_match', key: 'type', pattern: type}]})
/** Somebody whom this person doesn't want to hear of. */
export const ignored: Rule = {rule_id: 'loud', enabled: true, default: false, actions: [], conditions: [{kind: 'event_match', key: 'sender', pattern: '@loud:x'}]}
const DEFAULTS: Rule[] = [{rule_id: '.m.rule.master', enabled: false, default: true, actions: []}, {rule_id: '.m.rule.reaction', enabled: true, default: true, actions: [], conditions: [{kind: 'event_match', key: 'type', pattern: 'm.reaction'}]}]

/** The part of a server that keeps push rules, as Synapse does it: what's written comes first, and keeps its switch. */
export const createServer = (own: Rule[] = []) => {
  const server = {
    own: structuredClone(own),
    /** What a device waits for before a request is done, and before it hears of it. */
    wait: async () => {},
    writes: 0,
    content: () => ({global: {override: [DEFAULTS[0], ...server.own, DEFAULTS[1]], underride: []}}),
    put: (rule: Rule) => {
      const enabled = server.own.find(({rule_id: id}) => id === rule.rule_id)?.enabled ?? true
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
    /** What the server does with something that happens. */
    actionsFor: (event: {type: string; room: string; sender: string; to?: string}): unknown[] => {
      const fields: Record<string, unknown> = {type: event.type, room_id: event.room, sender: event.sender, 'content.dev\\.achat\\.reacts_to': event.to}
      const matches = ({conditions = []}: Rule) => (conditions as {key: string; pattern?: string; value?: string}[]).every(({key, pattern, value}) => fields[key] === (pattern ?? value))
      return firstRules(server.content())!.map(rule => rule as unknown as Rule).find(rule => rule.enabled && matches(rule))?.actions ?? ['by another kind of rule']
    },
    /** A reaction that says it's for this person. */
    notifies: (roomId: string, to = ME): boolean => server.actionsFor({type: 'm.reaction', room: roomId, sender: '@ann:x', to}).includes('notify'),
  }
  return server
}
