/** A deploy takes the files of the version before off the server, so an achat that is open has to have them by then. */
const LOAD_AFTER_MS = 5000

/** Work for the background: gets a part of achat that isn't needed at the start. */
export const loadEarly = (load: () => Promise<unknown>) => () => {
  const timer = setTimeout(() => void load().catch(() => {}), LOAD_AFTER_MS)
  return () => clearTimeout(timer)
}
