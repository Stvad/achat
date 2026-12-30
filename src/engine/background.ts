// What the service worker gave the browser to deliver once achat had left the screen (public/sw/deliveries.js). Only Chromium can. The types don't know it.
interface Background {
  get(id: string): Promise<{abort(): Promise<boolean>} | undefined>
  getIds(): Promise<string[]>
}

const background = async (): Promise<Background | undefined> =>
  (await navigator.serviceWorker?.getRegistration() as {backgroundFetch?: Background} | undefined)?.backgroundFetch

/** Ends the one for this address, and what the browser shows of it. */
export const stopInBackground = async (address: string): Promise<void> => {
  await (await (await background())?.get(address))?.abort()
}

/** Signing out deletes the files. What the browser has of them by then ends here. */
export const forgetInBackground = async (): Promise<void> => {
  const here = await background()
  await Promise.all((await here?.getIds() ?? []).map(async id => (await here!.get(id))?.abort()))
}
