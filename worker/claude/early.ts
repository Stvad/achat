// A ✅ on a request's pull request while its checks still run. It's kept for exactly what the message
// showed, and merges that once they've passed. Whatever happens in between ends it: first in the
// database, so that nothing that fails after that can bring it back, and then in the chat.
import type {Approved} from '../../merge/door'
import {quotedBy, showInstead, tellAsker, threadOf, type Desk} from './desk'
import type {Changes, Checks, Pull} from './github'
import {fields, type Fields, type MatrixEvent} from './matrix'
import type {Proposal} from './proposals'
import {parseApproval} from './request'
import {around} from './report'
import type {Run} from './runs'
import {approverOf, mayMerge} from './touched'

export interface Tick {
  /** The reaction. */
  id: string
  message_id: string
  person: string
  at: number
}
export interface Approval extends Tick {
  pull: number
  about: string
}
/** What the checks and a merge say, once they say something. */
export type State = 'passed' | 'failed' | 'conflict' | null

/** Stands for all that somebody approves. */
export const keyOf = ({sha, changes, words}: Approved) => [sha, changes, words].join('-')

/** Only the checks can still change what becomes of it. A draft is still being reviewed. */
export const onlyWaitsForChecks = (pull: Pull, checks: Checks): boolean => pull.isOurs && !pull.draft && checks.state === 'running'

/** Whether something is still being done about it: somebody wrote after its commit, or its session hasn't
 *  got all yet, or is repairing it, and each try would be one more message. */
export const isUnsettled = async ({runs, proposals}: Desk, run: Run, {number, seen_at: seenAt, fresh_at: freshAt}: Proposal): Promise<boolean> =>
  (run.written_at ?? 0) > seenAt! || (await runs.waiting(run)).length > 0 || (await proposals.repairs(number)).some(({at}) => at >= (freshAt ?? 0))

/** Why the message that asked early no longer counts, or null if it does. */
export const whyOver = ({reported, ended_because: ended}: Proposal, pull: Pull, state: State, changes: Changes | null, now: Approved): string | null =>
  ended ?? (!pull.isOurs ? 'it no longer goes into the main branch'
    : pull.draft ? 'it’s a draft again'
    : !reported?.startsWith(`${pull.sha}-`) ? 'it has changed since'
    : state === 'failed' ? 'its checks failed'
    : state === 'conflict' ? 'it doesn’t fit with other changes made since'
    : !reported.startsWith(keyOf(now)) ? 'its description or what merging it does has changed'
    : changes && !approverOf(changes) ? 'a ✅ can no longer merge it'
    : null)

/** Ends what an early message asked for, and every ✅ on it, for good. Safe to repeat. */
export const end = async (desk: Desk, run: Run, proposal: Proposal, why: string): Promise<Proposal> => {
  const {number, offer_id: offer} = proposal
  if (proposal.ended_because === null && !await desk.proposals.endOffer(proposal, why)) throw new Error('Another look was faster')
  // Only now, because from here on none can be added.
  const approvals = await desk.proposals.approvals(number)
  if (approvals.length) await tellAsker(desk, run, `${number}-${approvals.at(-1)!.id}-over`, `I haven’t merged it, because ${why}. So the ✅ no longer counts. I’ll ask for a new one when there’s something to approve.`, approvals.map(({person}) => person))
  // Without its words if they can't be had: until this is through, nothing is asked anew.
  if (offer) await showInstead(desk, offer, `${run.id}-${number}-over-${desk.now}`,
    around(number, await quotedBy(desk, offer).catch(() => ''), `This no longer counts, because ${why}. When there’s something to approve, I’ll post a new message.`))
  const closed = await desk.proposals.closeOffer(proposal)
  if (!closed) throw new Error('Another look was faster')
  return closed
}

/** Changes the message that asks. Of several looks at once only one may, and the others come again. */
export const showOffer = async (desk: Desk, run: Run, proposal: Proposal, body: string, reported: string, more: Fields): Promise<Proposal> => {
  // Until it's shown, it's noted as something else, so that the next look does it again if this one is cut off.
  const unshown = `${reported}-unshown`
  if (!await desk.proposals.moveOffer(proposal, unshown)) throw new Error('Another look was faster')
  await showInstead(desk, proposal.offer_id!, `${run.id}-${proposal.number}-offer-${desk.now}`, body, more)
  await desk.proposals.moveOffer({...proposal, reported: unshown}, reported)
  return {...proposal, reported}
}

// Cloudflare lets us ask others only so often in one call.
const PAGES = 5
const LOOK_UPS = 10

/** The message that this one changes or answers, or null. */
const targetOf = ({content}: MatrixEvent): string | null => {
  const {rel_type: relation, event_id: related, 'm.in_reply_to': answered} = fields(content['m.relates_to'])
  const target = relation === 'm.replace' ? related : fields(answered).event_id
  return typeof target === 'string' ? target : null
}
/** Whether something in the room was said in a thread, or changes or answers something there, over however
 *  many steps. Also if that's too much to find out. */
const connectThread = ({matrix}: Desk, thread: string) => {
  const known = new Map<string, MatrixEvent | null>()
  let lookUps = 0
  return {
    saw: (events: MatrixEvent[]) => { for (const event of events) known.set(event.id, event) },
    has: async (event: MatrixEvent): Promise<boolean> => {
      const passed = new Set<string>()
      for (let current: MatrixEvent | null = event; current && !passed.has(current.id);) {
        if (threadOf(current) === thread) return true
        passed.add(current.id)
        const target: string | null = threadOf(current) === current.id ? targetOf(current) : null
        if (target === null) return false
        if (!known.has(target)) {
          if (++lookUps > LOOK_UPS) return true
          known.set(target, await matrix.event(target))
        }
        current = known.get(target)!
      }
      return false
    },
  }
}

/** Goes back through the room to the latest of these that is still there and enough for `changes`. `objected`:
 *  somebody has said something in the thread since, whoever it is and in whatever way, and that may be a
 *  no. It's read from the room, because not everything that's said there is for us. */
export const judge = async (desk: Desk, thread: string, ticks: Tick[], changes: Changes): Promise<'approved' | 'objected' | null> => {
  const {matrix, settings} = desk
  const left = new Map(ticks.map(tick => [tick.id, tick]))
  const inThread = connectThread(desk, thread)
  let [isObjected, from]: [boolean, string | null] = [false, null]
  for (let page = 0; page < PAGES; page++) {
    const {events, older} = await matrix.messages(from)
    inThread.saw(events)
    for (const event of events) {
      const tick = left.get(event.id)
      if (tick) {
        left.delete(tick.id)
        if (parseApproval(event) === tick.message_id && mayMerge(settings.people.get(tick.person), changes)) return isObjected ? 'objected' : 'approved'
        if (!left.size) return null
      } else isObjected ||= event.type === 'm.room.message' && event.sender !== settings.claude && await inThread.has(event)
    }
    if (older === null) throw new Error('A ✅ isn’t in the room yet')
    from = older
  }
  return 'objected' // or perhaps not, but there's too much to read
}
