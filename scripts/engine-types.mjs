// Our additions to Sable's generated types, when Sable's own have moved on.
import {stripTypeScriptTypes} from 'node:module'

/** Its events. Each names the fields of all others, as ones that it never has. So any new field anywhere is in the list of
 *  each of them, and has to be in that of ours. */
const EVENTS = /^export type CoreEvent =$[^]*?(?=^export )/m
const LIST = /\{ \w+\?: never(?:; \w+\?: never)* \}/g
const namesIn = list => [...list.matchAll(/(\w+)\?: never/g)].map(([, name]) => name)
const eventsIn = text => EVENTS.exec(text)?.[0] ?? ''
const fieldsOf = text => new Set((eventsIn(text).match(LIST) ?? []).flatMap(namesIn))
/** What a part of a patch is about, before or after it. */
const sideOf = (part, without) => part.split('\n').slice(1).filter(line => !line.startsWith(without)).map(line => line.slice(1)).join('\n')

/** Our patch of `before`, for `now`: the same, but for the fields that Sable's events have or haven't any more since then.
 *  Null if there are none, or if ours has one that no other has now, because then all others change too. Nothing else is looked at here: whether it
 *  fits is for `git apply` to say, which wants every line around ours to be as the patch has it. */
export const bringAlong = (patch, before, now) => {
  const [old, those] = [fieldsOf(before), fieldsOf(now)]
  const [added, removed] = [[...those.difference(old)].sort(), [...old.difference(those)].sort()]
  if (!added.length && !removed.length) return null
  const [head, ...parts] = patch.split(/^(?=@@ )/m)
  const lacking = (text, name) => (text.match(LIST) ?? []).filter(list => !namesIn(list).includes(name)).length
  const brought = parts.map(part => {
    const [theirs, ours] = [sideOf(part, '+'), sideOf(part, '-')]
    if (!eventsIn(before).includes(theirs)) return part
    if (removed.some(name => lacking(ours, name) > lacking(theirs, name))) return null
    return part.replace(LIST, list => `{ ${[...new Set(namesIn(list)).difference(new Set(removed)), ...added].sort().map(name => `${name}?: never`).join('; ')} }`)
  })
  return brought.includes(null) ? null : {patch: head + brought.join(''), added, removed}
}

/** Whether what runs is the same with our additions, wherever they went. Comments count as well. Also false for what can't be
 *  read as TypeScript. */
export const addsOnlyTypes = (before, after) => {
  const [old, now] = [before, after].map(text => {
    try {
      return stripTypeScriptTypes(text).replace(/\s+/g, ' ')
    } catch {
      return null
    }
  })
  return old !== null && old === now
}
