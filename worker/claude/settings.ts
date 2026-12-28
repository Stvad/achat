export const REPOSITORY = 'Stvad/achat'
export const BASE_BRANCH = 'main'
/** Where .github/workflows/engine-update.yml offers a newer engine (`BRANCH` in scripts/engine-update.mjs). */
export const ENGINE_BRANCH = 'engine-update'
/** Tells Claude's pushes from those for people's devices, at the same gateway. */
export const APP_ID = 'dev.achat.claude'

export interface Settings {
  homeserver: string
  room: string
  /** Claude's own Matrix id. */
  claude: string
  owner: string
  dailyLimit: number
  /** Whether the owner's own request merges by itself if it changes nothing sensitive. Off unless it's turned
   *  on: nobody has read what merges that way, and a forged request can too (docs/decisions/0008-deploying.md). */
  ownerSkipsApproval: boolean
}

/** Throws rather than guess: a wrong setting here could let the wrong person ask. */
export const parseSettings = (json: string): Settings => {
  const {homeserver, room, claude, owner, dailyLimit = 10, ownerSkipsApproval = false} = JSON.parse(json) as Record<string, unknown>
  const person = (value: unknown): value is string => typeof value === 'string' && /^@[^:]+:.+$/.test(value)
  if (typeof homeserver !== 'string' || !/^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1):)[^/]+$/.test(homeserver)) throw new Error('CLAUDE_SETTINGS: homeserver must be an https address without anything after the name')
  if (typeof room !== 'string' || !room.startsWith('!')) throw new Error('CLAUDE_SETTINGS: room must be a room id, which starts with !')
  if (!person(claude) || !person(owner)) throw new Error('CLAUDE_SETTINGS: claude and owner must be Matrix ids')
  if (typeof dailyLimit !== 'number' || !Number.isSafeInteger(dailyLimit) || dailyLimit < 0) throw new Error('CLAUDE_SETTINGS: dailyLimit must be a whole number')
  if (typeof ownerSkipsApproval !== 'boolean') throw new Error('CLAUDE_SETTINGS: ownerSkipsApproval must be true or false')
  return {homeserver, room, claude, owner, dailyLimit, ownerSkipsApproval}
}
