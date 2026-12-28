// The owner's approval of a request's pull request while its checks still run, with a passkey. It's kept
// for exactly what was signed, and merges that once they've passed. Whatever happens in between ends it:
// first in the database, so that nothing that fails after that can bring it back, and then in the chat.
import type {Approved} from '../../merge/door'
import {quotedBy, showInstead, threadOf, type Desk} from './desk'
import type {Changes, Checks, Pull} from './github'
import {Refusal, fields, type Fields, type MatrixEvent} from './matrix'
import type {Proposal} from './proposals'
import {around, notReady} from './report'
import {whyReviewed} from './review'
import type {Run} from './runs'
import {whyNoButton} from './touched'

export interface Signature {
  pull: number
  /** The message that asked. */
  message_id: string
  passkey: string
  /** The name of the device whose passkey signed. */
  device: string
  about: string
  /** The last thing in the room when it was given. */
  after_id: string
}
/** What the checks and a merge say, once they say something. */
export type State = 'passed' | 'failed' | 'conflict' | null

/** Stands for all that somebody approves. */
export const keyOf = ({sha, changes, words}: Approved) => [sha, changes, words].join('-')

/** The same without what a review found, which isn't in the pull request itself. */
export const contentOf = (key: string) => key.split(/[+~]/)[0]

/** How we note what a message that asks for approval says. Those of versions that asked for a ✅, or for the fingerprint
 *  at another address, are noted without the word in the middle, so each is said anew at the next look. */
export const askedOf = (now: Approved, outcome: 'running' | 'approved' | 'passed') => `${keyOf(now)}-page-${outcome}`

/** The owner's approval of exactly this, as long as the message that asked for it counts. That is compared, because
 *  an older version, if we go back to it for a while, ends messages and leaves this. */
export const approvalOf = async (proposals: Desk['proposals'], {number, offer_id: offer}: Proposal, now: Approved): Promise<Signature | null> => {
  const signature = offer === null ? null : await proposals.signature(number)
  return signature?.about === keyOf(now) && signature.message_id === offer ? signature : null
}

/** The message about a pull request, whatever it says now. */
export const messageAbout = ({offer_id: offer, result_id: result, message_id: message}: Proposal): string | null => offer ?? result ?? message

/** Stands for the message that asks the owner to approve it, and what it asks. Another one once that was taken back and asked
 *  anew. Null while nothing asks, or while it's being changed: it may say already that it no longer counts. */
export const askedIn = ({state, run_id: run, offer_id: offer, ended_because: ended, result_id: result, message_id: message, announced_at: at, asks, reported}: Proposal): string | null => {
  if (state !== 'open' || ended !== null || reported === null || reported.includes('-unshown')) return null
  if (run !== null && offer !== null) return `${offer} ${asks}`
  const asking = run === null ? message : result
  return asking && `${asking} ${at}`
}

/** Only the checks can still change what becomes of it. A draft is still being reviewed. */
export const onlyWaitsForChecks = (pull: Pull, checks: Checks): boolean => pull.isOurs && !pull.draft && checks.state === 'running'

/** Whether something is still being done about it: somebody wrote after its commit, or its session hasn't
 *  got all yet, or is repairing it, and each try would be one more message. */
export const isUnsettled = async ({runs, proposals}: Desk, run: Run, {number, seen_at: seenAt, fresh_at: freshAt}: Proposal): Promise<boolean> =>
  (run.written_at ?? 0) > seenAt! || (await runs.waiting(run)).length > 0 || (await proposals.repairs(number)).some(({at}) => at >= (freshAt ?? 0))

/** Two of the reasons below, which say already that it's something else now. */
export const CHANGES = ['it has changed since', 'its description or what merging it does has changed'] as const
/** Why the message that asked early no longer counts, or null if it does. */
export const whyOver = ({reported, ended_because: ended}: Proposal, pull: Pull, state: State, changes: Changes | null, now: Approved): string | null =>
  ended ?? (!pull.isOurs ? 'it no longer goes into the main branch'
    : pull.draft ? 'it’s a draft again'
    : !reported?.startsWith(`${pull.sha}-`) ? CHANGES[0]
    : state === 'failed' ? 'its checks failed'
    : state === 'conflict' ? 'it doesn’t fit with other changes made since'
    : !reported.startsWith(`${keyOf(now)}-`) ? (reported.startsWith(contentOf(keyOf(now))) ? whyReviewed(reported, now.words) : CHANGES[1])
    : changes && whyNoButton(changes) ? 'the button can no longer merge it'
    : null)

/** Ends what an early message asked for, and an approval of that, for good. That one was given and ended is noted, for
 *  `sayOwed`. `isOver`: nothing will ask again. Safe to repeat. */
export const end = async (desk: Desk, run: Run, proposal: Proposal, why: string, isOver = false): Promise<Proposal> => {
  const {number, offer_id: offer} = proposal
  if (proposal.ended_because === null && !await desk.proposals.endOffer(proposal, why, desk.now)) throw new Error('Another look was faster')
  // Without its words if they can't be had: until this is through, nothing is asked anew. Unless the homeserver never takes it.
  if (offer) await showInstead(desk, offer, `${run.id}-${number}-over-${desk.now}`,
    around(number, await quotedBy(desk, offer).catch(() => ''), isOver ? `This no longer counts, because ${why}.` : notReady(why))).catch(error => {
      if (!(error instanceof Refusal)) throw error
      console.error('Couldn’t say in the message that it no longer counts', error)
    })
  const closed = await desk.proposals.closeOffer(proposal)
  if (!closed) {
    await desk.proposals.unshow(number, desk.now)
    throw new Error('Another look was faster')
  }
  return closed
}

/** Changes the message that asks. Of several looks at once only one may, and the others come again. Null if something else
 *  happened with it meanwhile: this change may have come after that, and hide what the message said about it. */
export const showOffer = async (desk: Desk, run: Run, proposal: Proposal, body: string, reported: string, more: Fields): Promise<Proposal | null> => {
  // Until it's shown, it's noted as something else, so that the next look does it again if this one is cut off.
  const unshown = `${reported}-unshown`
  if (!await desk.proposals.moveOffer(proposal, unshown)) throw new Error('Another look was faster')
  await showInstead(desk, proposal.offer_id!, `${run.id}-${proposal.number}-offer-${desk.now}`, body, more)
  return await desk.proposals.moveOffer({...proposal, reported: unshown}, reported) ? {...proposal, reported} : null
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

/** Whether somebody has said something in the thread after that point, whoever it is and in whatever way: it may
 *  be a no. It's read from the room, because not everything that's said there is for us. */
export const hasObjection = async (desk: Desk, thread: string, after: string): Promise<boolean> => {
  const {matrix, settings} = desk
  const inThread = connectThread(desk, thread)
  let from: string | null = null
  for (let page = 0; page < PAGES; page++) {
    const {events, older} = await matrix.messages(from)
    inThread.saw(events)
    for (const event of events) {
      if (event.id === after) return false
      if (event.type === 'm.room.message' && event.sender !== settings.claude && await inThread.has(event)) return true
    }
    if (older === null) throw new Error('The room doesn’t show all that was there before')
    from = older
  }
  return true // or perhaps not, but there's too much to read
}
