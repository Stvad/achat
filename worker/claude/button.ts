// What the page for merging with a passkey may have done here. Whoever calls this has checked the
// signature (merge/door.ts). Nothing on the internet may reach it by itself.
import type {Main} from '../../merge/door'
import type {Desk} from './desk'
import {approvalOf} from './early'
import {foundIn, mergedIn} from './found'
import {isMerged} from './proposals'
import {mergeSigned, sayRefused} from './results'

export const connectButton = (desk: Desk): Main => ({
  show: async number => {
    const known = await desk.proposals.byNumber(number)
    if (!known) return null
    // Also before the chat could be told.
    const proposal = isMerged(known) ? {...known, state: 'merged' as const} : known
    const {state} = proposal
    const found = foundIn(proposal)
    if (!found) return {view: {state, change: mergedIn(proposal)}, approve: null}
    return {view: {state, change: {...found.change, isApproved: found.change.isRunning && await approvalOf(desk.proposals, proposal, found.approve) !== null}}, approve: found.change.problem === null ? found.approve : null}
  },
  merge: (approved, by, order) => mergeSigned(desk, approved, by, order),
  refused: (approved, once, why) => sayRefused(desk, approved, once, why),
  tell: async (occasion, words) => {
    await desk.matrix.send(`claude-passkey-${occasion}`, {msgtype: 'm.text', body: words, 'm.mentions': {user_ids: [desk.settings.owner]}})
  },
})
