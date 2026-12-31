import type {RecoveryState} from './useRecovery'

const LATER_KEY = 'achat.recovery-later'
const WEEK_MS = 7 * 24 * 60 * 60 * 1000

/** Counts for one person and what they were told: a key that isn't saved is news to someone who put off making one. */
const subject = (userId: string, state: RecoveryState) => `${state} ${userId}`

export const isPutOff = (userId: string, state: RecoveryState): boolean => {
  const [since, ...about] = (localStorage.getItem(LATER_KEY) ?? '').split(' ')
  return about.join(' ') === subject(userId, state) && Date.now() - Number(since) < WEEK_MS
}
export const putOff = (userId: string, state: RecoveryState): void => {
  try {
    localStorage.setItem(LATER_KEY, `${Date.now()} ${subject(userId, state)}`)
  } catch (error) {
    console.warn('“Later” can’t be remembered', error)
  }
}
/** What was put off about something else stays. */
export const forgetPutOffOf = (userId: string, state: RecoveryState): void => {
  if (isPutOff(userId, state)) localStorage.removeItem(LATER_KEY)
}
export const forgetPutOff = async (): Promise<void> => localStorage.removeItem(LATER_KEY)
