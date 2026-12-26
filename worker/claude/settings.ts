export const REPOSITORY = 'Stvad/achat'
export const BASE_BRANCH = 'main'
/** Tells Claude's pushes from those for people's devices, at the same gateway. */
export const APP_ID = 'dev.achat.claude'

/** `owner`: may ask and approve. `admin`: may approve. All three are on the list of people who may ask,
 *  but who gets their request worked on also depends on the builder (`Builder.worksFor`). */
export type Role = 'owner' | 'admin' | 'friend'

export interface Settings {
  homeserver: string
  room: string
  /** Claude's own Matrix id. */
  claude: string
  people: ReadonlyMap<string, Role>
  dailyLimit: number
  /** Whether the owner's own request merges without a ✅ if it changes nothing sensitive. Off unless
   *  it's turned on: nobody has read what merges that way (docs/decisions/0008-deploying.md). */
  ownerSkipsApproval: boolean
}

const strings = (value: unknown): string[] => {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) throw new Error('CLAUDE_SETTINGS: admins and friends must be lists of Matrix ids')
  return value
}

/** Throws rather than guess: a wrong setting here could let the wrong person approve. */
export const parseSettings = (json: string): Settings => {
  const {homeserver, room, claude, owner, admins, friends, dailyLimit = 10, ownerSkipsApproval = false} = JSON.parse(json) as Record<string, unknown>
  const person = (value: unknown): value is string => typeof value === 'string' && /^@[^:]+:.+$/.test(value)
  if (typeof homeserver !== 'string' || !/^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1):)[^/]+$/.test(homeserver)) throw new Error('CLAUDE_SETTINGS: homeserver must be an https address without anything after the name')
  if (typeof room !== 'string' || !room.startsWith('!')) throw new Error('CLAUDE_SETTINGS: room must be a room id, which starts with !')
  if (!person(claude) || !person(owner)) throw new Error('CLAUDE_SETTINGS: claude and owner must be Matrix ids')
  if (typeof dailyLimit !== 'number' || !Number.isSafeInteger(dailyLimit) || dailyLimit < 0) throw new Error('CLAUDE_SETTINGS: dailyLimit must be a whole number')
  if (typeof ownerSkipsApproval !== 'boolean') throw new Error('CLAUDE_SETTINGS: ownerSkipsApproval must be true or false')
  const people = new Map<string, Role>([
    ...strings(friends).map(id => [id, 'friend'] as const),
    ...strings(admins).map(id => [id, 'admin'] as const),
    [owner, 'owner'],
  ])
  return {homeserver, room, claude, people, dailyLimit, ownerSkipsApproval}
}

export const mayApprove = (role: Role | undefined): boolean => role === 'owner' || role === 'admin'
