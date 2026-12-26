// A homeserver's push rules, for the tests.

export const ROOM = '!room:x'
export interface Rule {rule_id: string; enabled: boolean; actions?: unknown; conditions?: unknown; default?: boolean}
const noise = (id: string): Rule => ({rule_id: id, default: true, enabled: true, actions: ['notify'], conditions: []})
/** As of a new account. */
export const NEW = {override: [noise('.m.rule.master')], underride: [noise('.m.rule.call'), noise('.m.rule.room_one_to_one'), noise('.m.rule.message')]}

/** The part of a homeserver that keeps push rules. */
export const createServer = (given: Record<string, Rule[]>) => {
  const rules = structuredClone(given)
  const written: string[] = []
  const call = async (method: string, path: string, body?: unknown) => {
    if (method === 'GET' && path === 'pushrules/global/') return structuredClone(rules)
    const [, kind, id, isSwitch] = /^pushrules\/global\/(\w+)\/([\w.]+)(\/enabled)?$/.exec(path)!
    written.push(`${method} ${kind}/${id}${isSwitch ?? ''}`)
    const old = rules[kind].find(rule => rule.rule_id === id)
    if (isSwitch) old!.enabled = (body as {enabled: boolean}).enabled
    else if (old) Object.assign(old, body)
    else rules[kind].unshift({rule_id: id, enabled: true, ...body as object})
  }
  return {rules, written, call}
}
export const ours = ({override}: Record<string, Rule[]>) => override.filter(({rule_id: id}) => id.startsWith('dev.achat.'))
