const QUIET_KEY = 'achat.devices-quiet'
const DAY_MS = 24 * 60 * 60 * 1000

/** Whoever knows the password can ask again and again, so after a "No" nothing more is said for a day. */
export const isQuiet = (): boolean => Date.now() - Number(localStorage.getItem(QUIET_KEY) ?? 0) < DAY_MS
export const beQuiet = (): void => {
  try {
    localStorage.setItem(QUIET_KEY, String(Date.now()))
  } catch (error) {
    console.warn('“No” can’t be remembered', error)
  }
}
export const forgetDevicesQuiet = async (): Promise<void> => localStorage.removeItem(QUIET_KEY)
