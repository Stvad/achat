// Takes notifications down so that they're surely gone. On Android, Chrome can delete what it knows of one and leave it on the screen. Then a tap
// on it does nothing, nobody hears of the tap, and `getNotifications` doesn't list it any more. It happens in two ways (read in the source of
// Chrome 159, and the first seen in a phone's log):
// - One that's closed right after it was shown. `showNotification` is done before Android has it: for an installed app, Chrome first asks around.
//   Closing is quicker, and the notification appears after that.
// - One from before Chrome was started anew. It only takes down those that it has shown since.
// So there each is shown again, without a sound, and closed once that must have arrived.
{
  const isAndroid = () => /Android/.test(self.navigator.userAgent)
  /** From showing one until Android surely has it. */
  const SETTLES_MS = 5000
  let last = 0

  const isClosing = one => !!one.data?.closing
  /** `isBare` if nothing of what it says may stay, not even if the browser ends us in between. */
  const showAgain = async ({title, body, icon, badge, tag, data, actions}, isBare) => {
    const closing = last = Math.max(Date.now(), last + 1)
    const quietly = {tag, silent: true, renotify: false, ...(badge && {badge})}
    if (isBare) await self.registration.showNotification('achat', {...quietly, body: '', data: {closing}})
    else await self.registration.showNotification(title, {...quietly, body, ...(icon && {icon}), data: {...data, closing}, actions: (actions ?? []).map(({action, title}) => ({action, title}))})
    return closing
  }
  const closeLater = async (tag, closing) => {
    await self.notes.pause(SETTLES_MS)
    // Not one that has taken its place.
    for (const one of await self.registration.getNotifications({tag})) if (one.data?.closing === closing) one.close()
  }

  self.closing = {
    isClosing,
    /** Resolves once others may be shown under the same tags. `goOnWith` gets what's left to do after that. */
    close: async (ones, goOnWith, isBare = false) => {
      if (!isAndroid()) return ones.forEach(one => one.close())
      for (const one of ones) if (isBare || !isClosing(one)) goOnWith(closeLater(one.tag, await showAgain(one, isBare)))
    },
  }
}
