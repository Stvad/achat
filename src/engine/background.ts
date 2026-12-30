// What the browser delivers by itself once achat has left the screen (public/sw/deliveries.js). Only Chromium can. The types don't know it.
interface Background {
  /** `result` is empty until it has ended. */
  get(id: string): Promise<{result: string; abort(): Promise<boolean>} | undefined>
  getIds(): Promise<string[]>
}

const registration = async () => await navigator.serviceWorker?.getRegistration() as {backgroundFetch?: Background} | undefined
const background = async (): Promise<Background | undefined> => (await registration())?.backgroundFetch

/** Whether a file goes on by itself once achat has left the screen. */
export const GOES_ON = 'BackgroundFetchManager' in globalThis
/** At once, because later there's little time. */
const parts = GOES_ON ? import('./backgroundParts') : null
parts?.catch(() => {}) // whoever needs them hears of it

/** Gives it all that's still to be delivered. */
export const goOnInBackground = async (): Promise<void> => {
  const [here, given] = await Promise.all([registration(), parts])
  if (here) await given?.giveToBrowser(here)
}

export const isInBackground = async (address: string): Promise<boolean> => (await (await background())?.get(address))?.result === ''

/** Ends the one for this address, and what the browser shows of it. */
export const stopInBackground = async (address: string): Promise<void> => {
  await (await (await background())?.get(address))?.abort()
}

/** Signing out deletes the files. What the browser has of them by then ends here. */
export const forgetInBackground = async (): Promise<void> => {
  const here = await background()
  await Promise.all((await here?.getIds() ?? []).map(async id => (await here!.get(id))?.abort()))
}
