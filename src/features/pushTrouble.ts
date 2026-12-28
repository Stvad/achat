// What to tell somebody when notifications can't be turned on. Imports nothing, like pushSubscription.ts.

/** Its message is for the person. `cause` is what the browser or a server said, for whoever helps them. */
export class PushTrouble extends Error {}

/** What a person reads, and in what words the browser or a server put it. */
export interface Trouble {
  words: string
  raw?: string
}
export const whatWentWrong = (error: unknown): Trouble => {
  if (!(error instanceof PushTrouble)) return {words: 'That didn’t work, and it isn’t your mistake. Check your connection and try again.', raw: String(error)}
  return {words: error.message, ...(error.cause !== undefined && {raw: String(error.cause)})}
}

export const blocked = (cause?: unknown): PushTrouble =>
  new PushTrouble('Notifications are blocked for achat. Allow them in the settings of your phone or browser, then try again.', {cause})

export const noServer = (cause: unknown): PushTrouble =>
  new PushTrouble('You did nothing wrong: achat’s server didn’t answer. Check your connection, or try again later.', {cause})

/** Only Chromium has `userAgentData`, and only Brave `brave`, so TypeScript has neither. */
interface Browser extends Navigator {
  userAgentData?: {brands: readonly {brand: string}[]}
}
/** Tablets can say that they're a computer, but not that they have no touch screen. */
const isTouched = (system: RegExp) => navigator.maxTouchPoints > 0 && system.test(navigator.userAgent)
const isAndroid = () => isTouched(/Linux/)
const isAppleTouch = () => isTouched(/Mac OS X/)
/** Brave has the setting only on computers: on Android, notifications come through the phone (`use_gcm_from_platform`). */
const hasBraveSetting = () => 'brave' in navigator && !isAndroid() && !isAppleTouch()
/** On iPhones and iPads, all browsers are Safari inside. */
const canChromeDoMore = () => !isAppleTouch() && !(navigator as Browser).userAgentData?.brands.some(({brand}) => brand === 'Google Chrome')

/** Chromium on Android has the same words for each reason: no Google services on the phone, a network that blocks them, or a passing failure. */
export const noPushService = (cause: unknown): PushTrouble => new PushTrouble(hasBraveSetting()
  ? 'You did nothing wrong: Brave keeps these notifications off until you allow them. In Brave’s settings, under “Privacy and security”, turn on “Use Google services for push messaging”. Then restart Brave and try again. If it’s on already, try another network.'
  : `You did nothing wrong: your browser couldn’t reach the service that delivers notifications. Try again in a moment, or on another network, with any VPN or ad blocker off.${canChromeDoMore() ? ' If that doesn’t help, try another browser, such as Chrome.' : ''}`, {cause})
