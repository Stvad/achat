/** What GitHub allows in the names of an owner and of a repository. */
const NAMES = /^([a-z\d](?:[a-z\d-]{0,38}))\/([\w.-]{1,100})$/i

/** `owner/name`, or null if it isn't one. Written by someone in the room, perhaps with another app. */
export const toRepository = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const [, owner, name] = NAMES.exec(value) ?? []
  return owner && !/^\.+$/.test(name) ? `${owner}/${name}` : null
}

/** The repository in what someone typed or pasted: `owner/name`, or the address of any page of it. */
export const findRepository = (typed: string): string | null => {
  const path = typed.trim().replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '')
  const [owner, name = ''] = path.split(/[/?#]/)
  return toRepository(`${owner}/${name.replace(/\.git$/, '')}`)
}

/**
 * A number after #, on its own: not in a word, an address or a decimal. GitHub counts from 1.
 * What comes before is a list of what may, because an address can end in nearly anything.
 */
export const ISSUE = /(?<=^|[\s([{<>|+"'“”„‘’‚«»‹›（「、。，,;:…*_~—–-]|#\d{1,7}\/)#([1-9]\d{0,6})(?![\p{L}\p{N}_]|[.,:/#-]\d)/gu
