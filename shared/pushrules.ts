// What Claude's homeserver pushes to the Worker. The setup and the Worker both keep it so, with this.

type Fields = Record<string, unknown>
const fields = (value: unknown): Fields => (typeof value === 'object' && value !== null ? value as Fields : {})

const is = (key: string, pattern: string) => ({kind: 'event_match', key, pattern})
const MESSAGE = is('type', 'm.room.message')
const RELATION = 'content.m\\.relates_to.rel_type'
/** All only in Claude's room. To take one away for good, `keepRules` would have to delete it. */
const OURS: Record<string, object[]> = {
  // By the words, because clients only put a mention's id in `m.mentions` when it was picked from a list.
  'dev.achat.ask': [MESSAGE, is('content.body', '@claude')],
  // What's written in a thread is for the session at work there, with or without @Claude.
  'dev.achat.thread': [MESSAGE, is(RELATION, 'm.thread')],
  // The transcript of a voice message is an edit, which doesn't say which thread it's in.
  'dev.achat.transcript': [MESSAGE, is('content.msgtype', 'm.audio'), is(RELATION, 'm.replace')],
  // Reactions are never pushed otherwise.
  'dev.achat.approve': [is('type', 'm.reaction')],
}
/** They would push every message. */
const TOO_MUCH = ['.m.rule.message', '.m.rule.room_one_to_one']

/** The same text for the same value, in whatever order its fields come. */
const inOrder = (value: unknown): string => JSON.stringify(value, (_, part: unknown) =>
  (typeof part === 'object' && part !== null && !Array.isArray(part) ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1))) : part)) ?? ''

/** Puts right what differs, and touches no other rule of the account. `call` asks the homeserver for a path
 *  after `/_matrix/client/v3/`, and rejects if that fails. */
export const keepRules = async (call: (method: 'GET' | 'PUT', path: string, body?: object) => Promise<unknown>, room: string): Promise<void> => {
  const {override, underride} = fields(await call('GET', 'pushrules/global/'))
  if (!Array.isArray(override) || !Array.isArray(underride)) throw new Error('The homeserver’s answer about push rules makes no sense')
  const find = (rules: unknown[], id: string) => rules.map(fields).find(({rule_id: other}) => other === id)
  for (const [id, more] of Object.entries(OURS)) {
    const wanted = {actions: ['notify'], conditions: [is('room_id', room), ...more]}
    const {actions, conditions, enabled} = find(override, id) ?? {}
    if (inOrder({actions, conditions}) !== inOrder(wanted)) await call('PUT', `pushrules/global/override/${id}`, wanted)
    if (enabled === false) await call('PUT', `pushrules/global/override/${id}/enabled`, {enabled: true}) // the call before leaves that
  }
  for (const id of TOO_MUCH)
    if (find(underride, id)?.enabled === true) await call('PUT', `pushrules/global/underride/${id}/enabled`, {enabled: false})
}
