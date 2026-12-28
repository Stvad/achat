// What the page for merging with a passkey may have done here. Whoever calls this has checked the
// signature (merge/door.ts). Nothing on the internet may reach it by itself.
import type {Main} from '../../merge/door'
import type {Desk} from './desk'
import {approvalOf} from './early'
import {foundIn, mergedIn} from './found'
import {mergeSigned, sayRefused} from './results'

export const connectButton = (desk: Desk): Main => ({
  show: async number => {
    const proposal = await desk.proposals.byNumber(number)
    if (!proposal) return null
    const {state} = proposal
    const found = foundIn(proposal)
    if (!found) return {view: {state, change: mergedIn(proposal)}, approve: null}
    return {view: {state, change: {...found.change, isApproved: found.change.isRunning && await approvalOf(desk.proposals, proposal, found.approve) !== null}}, approve: found.change.problem === null ? found.approve : null}
  },
  merge: (approved, by, order) => mergeSigned(desk, approved, by, order),
  refused: (pull, once, why) => sayRefused(desk, pull, once, why),
  tell: async (occasion, words) => {
    await desk.matrix.send(`claude-passkey-${occasion}`, {msgtype: 'm.text', body: words, 'm.mentions': {user_ids: [desk.settings.owner]}})
  },
})
