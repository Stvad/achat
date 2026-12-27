import type {ChatApi} from './api'
import type {ChatCore} from './core'
import {fieldsOf, type Raw} from './raw'

/** In a reaction: whose message it's for. Homeservers can't look that up for a push rule, so whoever reacts says it. */
export const REACTS_TO = 'dev.achat.reacts_to'

/** One rule for the whole account. Its switch is also where the person's choice is kept, so all of their devices have the same one. */
export const RULE = 'dev.achat.reactions'
/** For who hasn't chosen. */
const IS_ON_AT_FIRST = true
const NOTIFY = ['notify']
/** Each is one thing to put right, and other devices and apps can change something meanwhile. */
const MOST_ROUNDS = 10

const conditionsFor = (me: string) => [
  {kind: 'event_match', key: 'type', pattern: 'm.reaction'},
  {kind: 'event_property_is', key: `content.${REACTS_TO.replaceAll('.', '\\.')}`, value: me},
]
const isSame = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other)
const partsOf = ({kind, key, pattern, value}: Raw) => [kind, key, pattern ?? value]
/** Whether these are our conditions, in whatever order the server has their fields. */
const isFor = (me: string, given: unknown) => Array.isArray(given) && isSame(given.map(fieldsOf).map(partsOf), conditionsFor(me).map(partsOf))

/** The rules that come before all others, the first one first. Null if the answer makes no sense. */
export const firstRules = (content: unknown): readonly Raw[] | null => {
  const {override} = fieldsOf(fieldsOf(content).global)
  return Array.isArray(override) ? override.map(fieldsOf) : null
}
const find = (rules: readonly Raw[]) => rules.find(({rule_id: id}) => id === RULE)
/** Null if nobody has chosen, and no device has asked for them. */
const isOnIn = (rules: readonly Raw[]): boolean | null => {
  const ours = find(rules)
  return ours?.enabled === false ? false : isSame(ours?.actions, NOTIFY) ? true : null
}

const conditionsOf = ({conditions}: Raw) => (Array.isArray(conditions) ? conditions.map(fieldsOf) : [])
const isSilent = ({actions}: Raw) => Array.isArray(actions) && actions.every(action => action === 'dont_notify')
/** As every app mutes a room. Among these the order changes nothing. */
const isMute = (rule: Raw) => {
  const [{kind, key, pattern} = {} as Raw, ...more] = conditionsOf(rule)
  return isSilent(rule) && !more.length && kind === 'event_match' && key === 'room_id' && typeof pattern === 'string' && !/[*?]/.test(pattern)
}
/** Such as those with which the engine silences what isn't a message, in rooms that notify of everything. */
const isAboutOthers = (rule: Raw) => conditionsOf(rule).some(({kind, key, pattern, value}) => {
  const type = kind === 'event_match' ? pattern : kind === 'event_property_is' ? value : null
  return key === 'type' && typeof type === 'string' && !/[*?]/.test(type) && type.toLowerCase() !== 'm.reaction'
})

type Step = {put: Raw} | {actions: unknown[]} | {enabled: boolean}
/**
 * What to do next, so that in the end reactions to `me` notify, but none in a muted room. A new rule comes before all others, and so does one
 * that's written again: the engine can't say where. So ours says nothing until the mutes have been written after it.
 *
 * These rules count in the person's other apps, too. So none is written again but plain mutes, and not even those where another one says
 * something: it can be an exception to a mute. Then it's `blocked`.
 */
const nextStep = (rules: readonly Raw[], me: string, wanted: boolean): Step | 'blocked' | null => {
  const ours = find(rules)
  const isOurs = !!ours && isFor(me, ours.conditions)
  if (!wanted) return !isOurs ? {put: {rule_id: RULE, conditions: conditionsFor(me), actions: []}} : ours.enabled === false ? null : {enabled: false}
  const others = rules.filter(rule => rule !== ours && rule.default !== true)
  const below = isOurs ? others.filter(rule => rules.indexOf(rule) > rules.indexOf(ours)) : others
  const first = below.filter(rule => rule.enabled !== false && isSilent(rule) && !isAboutOthers(rule))
  if (first.length && !(first.every(isMute) && others.every(isSilent))) return ours && ours.enabled !== false && !isSilent(ours) ? {actions: []} : 'blocked'
  if (!isOurs) return {put: {rule_id: RULE, conditions: conditionsFor(me), actions: []}}
  if (ours.enabled === false) return {enabled: true}
  const mute = first.at(-1)
  if (mute) return {put: {rule_id: mute.rule_id, conditions: mute.conditions, actions: mute.actions}}
  return isSame(ours.actions, NOTIFY) ? null : {actions: NOTIFY}
}

export const createReactionRule = ({engine, userId, changed, onDispose}: ChatCore): Omit<ChatApi['reactionNotifications'], 'isSettled'> => {
  const {notifications, account} = engine.rpc
  let known: boolean | null = null
  let isBlocked = false
  let isAsked = false
  let turn: Promise<unknown> = Promise.resolve()

  /** From the server: what the engine has can be from before, or made up when it couldn't ask. */
  const read = async () => {
    const rules = firstRules(await account.data({event_type: 'm.push_rules'}))
    if (!rules) throw new Error('The server’s answer about notifications makes no sense.')
    isAsked = true
    const isOn = isOnIn(rules)
    if (isOn !== known) {
      known = isOn
      void changed()
    }
    return rules
  }
  const take = async (step: Step) => {
    if ('put' in step) await notifications.addPushRule({kind: 'override', rule: step.put})
    else if ('actions' in step) await notifications.setPushRuleActions({kind: 'override', rule_id: RULE, actions: step.actions})
    else await notifications.setPushRuleEnabled({kind: 'override', rule_id: RULE, enabled: step.enabled})
  }
  /** `wanted` is left out by who only puts right what's there. */
  const settle = async (wanted?: boolean) => {
    for (let round = 0; ; round++) {
      const rules = await read()
      // Asked each time, because somebody can turn it off on another device meanwhile.
      const step = nextStep(rules, userId, wanted ?? known ?? IS_ON_AT_FIRST)
      if (isBlocked !== (step === 'blocked')) {
        isBlocked = !isBlocked
        void changed()
      }
      if (!step || step === 'blocked') return
      // With many muted rooms there are as many rounds.
      if (round > MOST_ROUNDS + rules.length) throw new Error('Something else keeps changing the notifications of this account.')
      await take(step)
    }
  }
  const inTurn = (work: () => Promise<void>): Promise<void> => {
    const mine = turn.then(work)
    turn = mine.catch(() => {})
    return mine
  }

  const learn = () => void inTurn(async () => void await read()).catch(() => {})
  onDispose(engine.onEvent(({type}) => { if (type === 'notification_settings_changed') learn() }))
  return {
    isOn: () => {
      if (!isAsked) {
        isAsked = true
        learn()
      }
      return known
    },
    isBlocked: () => isBlocked,
    set: on => inTurn(() => settle(on)),
    keep: () => inTurn(() => settle()),
    // The rule stays, because somebody can turn it off on another device just now, and its switch is where that's kept.
    leave: () => inTurn(async () => {
      if (!find(await read())) return
      await take({actions: []})
      await read()
    }),
  }
}
