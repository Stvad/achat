// Whether an achat that's open in the background still hears anything. Its engine has the login, and nobody else may renew that. If achat
// could let go of it when it's asked, a notification could get its text all the same (#785). So far nothing comes of the answer: it's only
// noted (`texts.js`), because nobody knows what a phone does to a page that it has put to sleep.
{
  /** As in src/app/hears.ts. Each page that knows the question has the lock: from an older one, no answer says nothing. */
  const HEARS = 'achat-hears'
  const LOOK_MS = 600
  const ANSWERS_WITHIN_MS = 4000
  const {within} = self.notes
  const canAnswer = async () => (await self.navigator.locks.query()).held.some(({name}) => name === HEARS)

  /** What achat said, and after how long. Without `ms` it didn't hear. Undefined if no achat is there that knows the question. */
  self.askAchat = async () => {
    if (!await within(LOOK_MS, canAnswer(), false)) return undefined
    const [at, asks, channel] = [Date.now(), crypto.randomUUID(), new BroadcastChannel(HEARS)]
    const {promise, resolve} = Promise.withResolvers()
    channel.onmessage = ({data: {answers, ...said}}) => { if (answers === asks) resolve({...said, ms: Date.now() - at}) }
    channel.postMessage({asks})
    const heard = await within(ANSWERS_WITHIN_MS, promise, {})
    channel.close()
    return heard
  }
}
