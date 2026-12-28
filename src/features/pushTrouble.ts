// What to tell somebody when notifications can't be turned on. Imports nothing, so that all push code can use it.

/** All of it is for the person, but `raw`: what the browser or a server said, for whoever helps them. */
interface Trouble {
  words: string
  /** Each may help by itself, the easiest first. */
  steps?: readonly string[]
  careful?: string
  raw?: string
}
export class PushTrouble extends Error {
  constructor(readonly trouble: Trouble) {
    super(trouble.words)
  }
}

export const whatWentWrong = (error: unknown): Trouble => (error instanceof PushTrouble ? error.trouble
  : {words: 'That didn’t work, and it isn’t your mistake. Check your connection and try again.', raw: String(error)})

export const BLOCKED = 'Notifications are blocked for achat. Allow them in the settings of your phone or browser, then try again.'
export const blocked = (raw?: string): PushTrouble => new PushTrouble({words: BLOCKED, raw})

export const noServer = (error: unknown): PushTrouble =>
  new PushTrouble({words: 'You did nothing wrong: achat’s server didn’t answer. Check your connection, or try again later.', raw: String(error)})

/** An iPad can say that it's a Mac. */
export const isApple = (): boolean => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
/** A tablet can say that it's a computer. This takes a Linux laptop with a touch screen for one. */
const isAndroid = () => navigator.maxTouchPoints > 0 && /Linux/.test(navigator.userAgent)
const isChrome = () => (navigator as {userAgentData?: {brands: readonly {brand: string}[]}}).userAgentData?.brands.some(({brand}) => brand === 'Google Chrome')

/** The browser got no address for notifications. Chromium on Android has the same words for each reason, so this names what's likely. */
export const noPushService = (raw: string): PushTrouble => {
  // All browsers there get it from Google Play services, so another browser won't help, and Brave has no setting for it.
  if (isAndroid()) return new PushTrouble({
    words: 'You did nothing wrong: your phone couldn’t get an address for notifications. One of these may help. Try again after each:',
    steps: ['Turn off any VPN, ad blocker or private DNS, or switch between Wi-Fi and mobile data.', 'Restart the phone.', 'Update your browser and Google Play services.'],
    careful: 'Please don’t delete achat or clear the browser’s data for this: the keys to your messages are in there.',
    raw,
  })
  if ('brave' in navigator && !isApple()) return new PushTrouble({
    words: 'You did nothing wrong: Brave keeps these notifications off until you allow them.',
    steps: ['In Brave’s settings, under “Privacy and security”, turn on “Use Google services for push messaging”.', 'Restart Brave, then try again here.', 'If it was on already, try another network.'],
    raw,
  })
  return new PushTrouble({
    words: 'You did nothing wrong: your browser couldn’t get an address for notifications. One of these may help. Try again after each:',
    steps: ['Wait a moment, or use another network.', 'Turn off any VPN or ad blocker.', ...(isApple() || isChrome() ? [] : ['Use another browser, such as Chrome.'])],
    raw,
  })
}
